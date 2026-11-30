-- Youyou's personal blog. Execute as the project owner in Supabase SQL Editor.
-- Public clients use only the publishable key; all writes are checked by RLS.
begin;
create schema if not exists blog_private;
revoke all on schema blog_private from public, anon, authenticated;
create table if not exists blog_private.owner_emails (
  email text primary key check (email = lower(email))
);
alter table blog_private.owner_emails enable row level security;
revoke all on blog_private.owner_emails from public, anon, authenticated;

-- Supabase's verified email identity is checked against auth.users, never client metadata.
create or replace function public.is_blog_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u join blog_private.owner_emails o on lower(u.email) = o.email
    where u.id = auth.uid() and u.email_confirmed_at is not null
      and coalesce(u.is_anonymous, false) = false
  );
$$;
revoke all on function public.is_blog_owner() from public;
grant execute on function public.is_blog_owner() to anon, authenticated;

create table if not exists public.blog_posts (
  id text primary key check (id ~ '^[a-zA-Z0-9-]{1,100}$'),
  title text not null check (char_length(trim(title)) between 1 and 180),
  section text not null check (section in ('journal','reflections','projects','notes')),
  body_html text check (octet_length(body_html) <= 2000000),
  excerpt text not null default '' check (char_length(excerpt) <= 400),
  status text not null default 'draft' check (status in ('draft','published')),
  legacy_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);
alter table public.blog_posts enable row level security;
revoke all on public.blog_posts from public, anon, authenticated;
grant select on public.blog_posts to anon, authenticated;
grant insert, update on public.blog_posts to authenticated;
create policy posts_read on public.blog_posts for select to anon, authenticated
  using (status = 'published' or public.is_blog_owner());
create policy posts_author_insert on public.blog_posts for insert to authenticated
  with check (public.is_blog_owner());
create policy posts_author_update on public.blog_posts for update to authenticated
  using (public.is_blog_owner()) with check (public.is_blog_owner());
create index if not exists blog_posts_feed on public.blog_posts(section, status, published_at desc);

create or replace function blog_private.touch_post() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  if new.status = 'published' and new.published_at is null then new.published_at := now(); end if;
  return new;
end $$;
create trigger touch_blog_post before insert or update on public.blog_posts
  for each row execute function blog_private.touch_post();

create table if not exists public.blog_likes (
  post_id text not null references public.blog_posts(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id,user_id)
);
alter table public.blog_likes enable row level security;
revoke all on public.blog_likes from public, anon, authenticated;
-- Counts are exposed through the bounded stats function, not a list of visitors.
grant select on public.blog_likes to authenticated;
create policy likes_own on public.blog_likes for select to authenticated using (user_id = auth.uid());

create table if not exists public.blog_comments (
  id uuid primary key default gen_random_uuid(),
  post_id text not null references public.blog_posts(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(trim(display_name)) between 1 and 50),
  body text not null check (char_length(trim(body)) between 1 and 2000),
  status text not null default 'visible' check (status in ('visible','hidden')),
  created_at timestamptz not null default now()
);
alter table public.blog_comments enable row level security;
revoke all on public.blog_comments from public, anon, authenticated;
grant select, insert on public.blog_comments to authenticated;
grant select on public.blog_comments to anon;
create policy comments_read on public.blog_comments for select to anon, authenticated using (
  exists(select 1 from public.blog_posts p where p.id=post_id and p.status='published')
  and (status='visible' or user_id=auth.uid() or public.is_blog_owner())
);
create policy comments_insert on public.blog_comments for insert to authenticated with check (
  user_id=auth.uid() and status='visible'
  and exists(select 1 from public.blog_posts p where p.id=post_id and p.status='published')
);
create index if not exists blog_comments_post on public.blog_comments(post_id,created_at);
create index if not exists blog_comments_user on public.blog_comments(user_id,created_at);
create or replace function blog_private.limit_comments() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize per visitor so simultaneous requests cannot bypass the cooldown.
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text, 0));
  if exists(select 1 from public.blog_comments where user_id=new.user_id and created_at > now()-interval '45 seconds') then
    raise exception 'Please wait 45 seconds before leaving another comment.';
  end if;
  if (select count(*) from public.blog_comments where user_id=new.user_id and created_at > now()-interval '1 day') >= 10 then
    raise exception 'You have reached the daily limit of 10 comments.';
  end if;
  new.created_at := now();
  new.display_name := trim(new.display_name); new.body := trim(new.body);
  return new;
end $$;
create trigger limit_blog_comments before insert on public.blog_comments
  for each row execute function blog_private.limit_comments();

create or replace function public.blog_stats(post_ids text[])
returns table(post_id text, likes bigint, comments bigint, liked boolean)
language sql stable security definer set search_path = '' as $$
  select p.id,
    (select count(*) from public.blog_likes l where l.post_id=p.id),
    (select count(*) from public.blog_comments c where c.post_id=p.id and c.status='visible'),
    exists(select 1 from public.blog_likes l where l.post_id=p.id and l.user_id=auth.uid())
  from public.blog_posts p
  where p.id=any(post_ids) and p.status='published'
  limit 100;
$$;
revoke all on function public.blog_stats(text[]) from public;
grant execute on function public.blog_stats(text[]) to anon, authenticated;

create or replace function public.blog_toggle_like(target_post text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  if auth.uid() is null then raise exception 'Sign in to like a post.'; end if;
  if not exists(select 1 from public.blog_posts where id=target_post and status='published') then
    raise exception 'This post is not available.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_post || auth.uid()::text, 1));
  delete from public.blog_likes where post_id=target_post and user_id=auth.uid();
  get diagnostics removed = row_count;
  if removed > 0 then return false; end if;
  insert into public.blog_likes(post_id,user_id) values(target_post,auth.uid());
  return true;
end $$;
revoke all on function public.blog_toggle_like(text) from public;
grant execute on function public.blog_toggle_like(text) to authenticated;

create or replace function public.blog_moderate_comment(comment_id uuid, hide boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_blog_owner() then raise exception 'Only the author can moderate comments.'; end if;
  update public.blog_comments set status=case when hide then 'hidden' else 'visible' end where id=comment_id;
end $$;
revoke all on function public.blog_moderate_comment(uuid,boolean) from public;
grant execute on function public.blog_moderate_comment(uuid,boolean) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values ('blog-media','blog-media',false,6291456,array['image/jpeg','image/png','image/webp','image/gif'])
  on conflict(id) do nothing;
create policy blog_media_read on storage.objects for select to anon, authenticated using (
  bucket_id='blog-media' and (public.is_blog_owner() or exists(
    select 1 from public.blog_posts p where p.id=(storage.foldername(name))[1] and p.status='published'
  ))
);
create policy blog_media_upload on storage.objects for insert to authenticated with check (
  bucket_id='blog-media' and public.is_blog_owner()
  and exists(select 1 from public.blog_posts p where p.id=(storage.foldername(name))[1])
);
-- No public bucket, table deletes, arbitrary uploads or client-side admin grants.
commit;
