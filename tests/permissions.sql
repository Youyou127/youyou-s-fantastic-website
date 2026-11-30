-- Run as postgres in the SQL Editor. All fixtures and writes are rolled back.
begin;
insert into auth.users(id,email,email_confirmed_at,is_anonymous) values
 ('00000000-0000-4000-8000-000000000071',null,null,true),
 ('00000000-0000-4000-8000-000000000072','owner@youyou-tests.invalid',now(),false);
insert into blog_private.owner_emails values('owner@youyou-tests.invalid');
insert into public.blog_posts(id,title,section,status,body_html) values
 ('qa-visible','Transactional test','notes','published','<p>Test</p>'),
 ('qa-draft','Private draft test','notes','draft','<p>Private</p>');
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000071","role":"authenticated","is_anonymous":true}',true);
set local role authenticated;
do $$
begin
 if public.is_blog_owner() then raise exception 'Guest was granted author access'; end if;
 if exists(select 1 from public.blog_posts where id='qa-draft') then raise exception 'Guest can read a draft'; end if;
 begin
  insert into public.blog_posts(id,title,section) values('qa-forbidden','Forbidden','notes');
  raise exception 'Guest can create a post';
 exception when insufficient_privilege then null;
 end;
 if public.blog_toggle_like('qa-visible') is not true then raise exception 'Like failed'; end if;
 if public.blog_toggle_like('qa-visible') is not false then raise exception 'Unlike failed'; end if;
end $$;
insert into public.blog_comments(post_id,user_id,display_name,body)
 values('qa-visible','00000000-0000-4000-8000-000000000071','Fixture visitor','A transactional comment test.');
do $$
begin
 begin
  insert into public.blog_comments(post_id,user_id,display_name,body)
   values('qa-visible','00000000-0000-4000-8000-000000000071','Fixture visitor','Too soon.');
  raise exception 'Comment cooldown did not run';
 exception when raise_exception then
  if sqlerrm not like '%45 seconds%' then raise; end if;
 end;
end $$;
reset role;
select set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000072","role":"authenticated"}',true);
set local role authenticated;
do $$
declare comment_id uuid;
begin
 if not public.is_blog_owner() then raise exception 'Verified owner cannot edit'; end if;
 if not exists(select 1 from public.blog_posts where id='qa-draft') then raise exception 'Owner cannot read draft'; end if;
 update public.blog_posts set title='Updated draft' where id='qa-draft';
 if not found then raise exception 'Owner cannot update post'; end if;
 select id into comment_id from public.blog_comments where post_id='qa-visible';
 perform public.blog_moderate_comment(comment_id,true);
 if not exists(select 1 from public.blog_comments where id=comment_id and status='hidden') then raise exception 'Moderation failed'; end if;
end $$;
reset role;
select set_config('request.jwt.claims','{}',true);
set local role anon;
do $$
begin
 if exists(select 1 from public.blog_posts where id='qa-draft') then raise exception 'Public can see draft'; end if;
 if exists(select 1 from public.blog_comments where post_id='qa-visible') then raise exception 'Public can see hidden comment'; end if;
end $$;
reset role;
rollback;
select 'PASS: guest boundaries, owner updates, private drafts, comments, cooldown, likes and moderation; all fixtures rolled back' as result;
