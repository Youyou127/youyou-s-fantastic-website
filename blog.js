/* Browser-based publishing. Supabase RLS is the authority for every write. */
(async () => {
  'use strict';
  const config = window.YOUYOU_BLOG || {};
  const labels = {journal:'Journal',reflections:'Reflections',projects:'Projects',notes:'Notes'};
  const page = document.body.dataset.blogSection || '';
  const collectionPages={journal:'journal.html',reflections:'reflections.html',projects:'work.html',notes:'blog.html'};
  const collectionBack={journal:'All journal entries',reflections:'All reflections',projects:'All projects',notes:'All notes'};
  const oldWeek=/^#(week-[1-5])(?:&edit)?$/.exec(location.hash);
  if(oldWeek && ['journal','reflections'].includes(page) && !document.body.classList.contains('reading-page')){
    const next=new URL(`${page}-${oldWeek[1]}.html`,location.href);next.search=location.search;
    if(location.hash.endsWith('&edit'))next.searchParams.set('edit',`${page}-${oldWeek[1]}`);
    location.replace(next.href);return;
  }
  const preview = ['localhost','127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('editor-preview');
  const configured = /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(config.url || '') && !!config.publishableKey;
  let db, user=null, owner=false, guestRequest, activeEditor, toastTimer, saveTimer;
  const posts = new Map();
  const entryTargets = new Map();
  const expandedComments = new Set();
  const feedRequests = new WeakMap();
  const el = (tag,attrs={},text) => {
    const n=document.createElement(tag);
    for (const [key,value] of Object.entries(attrs)) {
      if (key==='class') n.className=value;
      else if(key.startsWith('on')) n.addEventListener(key.slice(2),value);
      else n.setAttribute(key,String(value));
    }
    if(text!==undefined) n.textContent=text;
    return n;
  };
  const button = (text,action,cls='blog-button') => el('button',{type:'button',class:cls,onclick:action},text);
  function message(target,text,error=false) { target.textContent=text; target.dataset.error=String(error); }
  function toast(text) {
    clearTimeout(toastTimer); let t=document.querySelector('.blog-toast');
    if(!t){t=el('div',{class:'blog-toast',role:'status'});document.body.append(t);}
    t.textContent=text;t.hidden=false;toastTimer=setTimeout(()=>{t.hidden=true;},5000);
  }
  function problem(error) {
    const s=error?.message || String(error);
    if(/anonymous_provider_disabled/i.test(s)) return 'Guest interactions are not available yet. Please try again later.';
    if(/rate|too many/i.test(s)) return 'Please wait a moment before trying again.';
    if(/jwt|session|token.*expired/i.test(s)) return 'Your session has expired. Please sign in again.';
    if(/fetch|network/i.test(s)) return 'Could not connect. Your writing is still here; please try again.';
    return s;
  }
  async function checked(query) { const {data,error}=await query;if(error)throw error;return data; }
  function clean(html) {
    if(!window.DOMPurify) throw new Error('The text editor could not load safely. Please refresh the page.');
    const result=DOMPurify.sanitize(html || '',{
      USE_PROFILES:{html:true,svg:true},
      FORBID_TAGS:['style','script','iframe','object','embed','form','input','button','textarea','select','foreignObject','animate','animateMotion','animateTransform','set','use'],
      FORBID_ATTR:['style','srcset'],
      ALLOW_DATA_ATTR:false,ADD_ATTR:['data-media-path'],
      SANITIZE_NAMED_PROPS:true
    });
    const box=document.createElement('div');box.innerHTML=result;
    box.querySelectorAll('a').forEach(a=>{a.rel='noopener noreferrer';a.target='_blank';});
    box.querySelectorAll('img').forEach(img=>{
      const src=img.getAttribute('src') || '';
      if(src.startsWith('data:') && !/^data:image\/(png|jpeg|gif|webp);base64,/i.test(src)) img.removeAttribute('src');
      if(img.hasAttribute('data-media-path')) img.removeAttribute('src');
      img.loading='lazy';
    });
    return box.innerHTML;
  }
  function renderHtml(target,html) { target.innerHTML=clean(html);hydrateMedia(target).catch(()=>toast('Some images could not load. Please refresh to try again.')); }
  async function hydrateMedia(root) {
    if(!db)return;
    const images=[...root.querySelectorAll('img[data-media-path]')];
    if(!images.length)return;
    const paths=[...new Set(images.map(i=>i.dataset.mediaPath))];
    const urls=await checked(db.storage.from(config.mediaBucket).createSignedUrls(paths,3600));
    const map=new Map(urls.filter(x=>x.signedUrl).map(x=>[x.path,x.signedUrl]));
    images.forEach(img=>{if(map.has(img.dataset.mediaPath))img.src=map.get(img.dataset.mediaPath);});
  }
  const when = date => date ? new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric'}).format(new Date(date)) : '';
  const readLocal = key => {try{return localStorage.getItem(key);}catch{return null;}};
  const writeLocal = (key,value) => {try{value===null?localStorage.removeItem(key):localStorage.setItem(key,value);return true;}catch{return false;}};

  function dialog(title,cls='') {
    const d=el('dialog',{class:`blog-dialog ${cls}`});
    const top=el('div',{class:'blog-dialog-top'}), h=el('h2',{},title), close=button('Close',()=>d.close(),'blog-close');
    h.id=`dialog-${crypto.randomUUID()}`;d.setAttribute('aria-labelledby',h.id);top.append(h,close);d.append(top);document.body.append(d);
    d.addEventListener('click',event=>{if(event.target===d){const r=d.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)d.close();}});
    d.addEventListener('close',()=>{d.remove();});return d;
  }
  const accountButton=button('Owner sign in',openLogin,'blog-button blog-account-button');
  const topbar=document.querySelector('.topbar');if(topbar)topbar.append(accountButton);
  const ownerBar=el('aside',{class:'blog-owner-bar','aria-label':'Author tools',hidden:true});
  ownerBar.append(el('strong',{},'Your writing desk'));
  const tools=el('div',{class:'blog-owner-actions'});
  tools.append(button('New post',()=>openEditor(), 'blog-button primary'),button('Posts & drafts',openManager,'blog-link-button'),button('Change password',()=>{if(db&&user&&!user.is_anonymous)openPasswordRecovery();else toast('Sign in to set your website password.');},'blog-link-button'));
  ownerBar.append(tools);document.body.prepend(ownerBar);
  const sizeObserver=new ResizeObserver(()=>{
    document.documentElement.style.setProperty('--author-bar-size',`${ownerBar.hidden?0:ownerBar.getBoundingClientRect().height}px`);
    document.documentElement.style.setProperty('--site-header-size',`${topbar?.getBoundingClientRect().height||78}px`);
  });
  sizeObserver.observe(ownerBar);if(topbar)sizeObserver.observe(topbar);
  function showOwnerTools() {
    ownerBar.hidden=!owner;accountButton.textContent=owner?'Sign out':'Owner sign in';
    document.querySelectorAll('[data-owner-only]').forEach(n=>n.hidden=!owner);
  }
  function authRedirect() {
    const redirect=new URL('blog.html',location.href);redirect.searchParams.set('desk','1');
    return redirect.href;
  }
  function openPasswordRecovery() {
    if(document.querySelector('.blog-recovery-dialog'))return;
    const d=dialog('Set your website password','blog-recovery-dialog');
    if(user?.email)d.append(el('p',{class:'blog-small'},`Account: ${user.email}`));
    const form=el('form'),field=el('label',{class:'blog-field'},'New password');
    const password=el('input',{class:'blog-input',type:'password',required:true,minlength:6,autocomplete:'new-password'});
    const status=el('p',{class:'blog-status',role:'status'}),submit=el('button',{type:'submit',class:'blog-button primary'},'Save password');
    field.append(password);form.append(field,submit,status);
    d.append(el('p',{},'Choose a password of at least 6 characters for signing in to your writing desk.'),form);
    form.addEventListener('submit',async event=>{
      event.preventDefault();submit.disabled=true;
      try{
        await checked(db.auth.updateUser({password:password.value}));
        form.reset();d.close();toast('Your website password is saved.');
      }catch(e){message(status,problem(e),true);}finally{submit.disabled=false;}
    });
    d.showModal();
  }
  async function openLogin() {
    if(owner){
      try{await checked(db.auth.signOut());user=null;owner=false;showOwnerTools();toast('You have signed out.');location.reload();}catch(e){toast(problem(e));}return;
    }
    const d=dialog('Back to your writing desk','blog-auth-dialog');
    const intro=el('p',{},'Sign in with your author email and website password.');
    const form=el('form'),emailField=el('label',{class:'blog-field'},'Email address');
    const email=el('input',{class:'blog-input',type:'email',required:true,autocomplete:'username',placeholder:'you@example.com'});
    const passwordField=el('label',{class:'blog-field'},'Password');
    const password=el('input',{class:'blog-input',type:'password',required:true,autocomplete:'current-password'});
    const status=el('p',{class:'blog-status',role:'status'}),submit=el('button',{type:'submit',class:'blog-button primary'},'Sign in');
    const reset=button('Set or reset password',()=>sendEmail('reset'),'blog-link-button');
    const magic=button('Email me a sign-in link',()=>sendEmail('magic'),'blog-link-button');
    emailField.append(email);passwordField.append(password);
    form.append(emailField,passwordField,submit,reset,magic,status);d.append(intro,form);
    async function runAuth(action){
      if(!db){message(status,'Publishing is being connected. Your existing portfolio is available to read.',true);return;}
      submit.disabled=reset.disabled=magic.disabled=true;
      message(status,'');
      try{await action();}catch(e){message(status,problem(e),true);}
      finally{submit.disabled=reset.disabled=magic.disabled=false;}
    }
    function sendEmail(mode){
      if(!email.reportValidity())return;
      return runAuth(async()=>{
        const address=email.value.trim();
        if(mode==='reset'){
          await checked(db.auth.resetPasswordForEmail(address,{redirectTo:authRedirect()}));
          message(status,'If this address is registered, check your inbox for a password setup link.');
        }else{
          await checked(db.auth.signInWithOtp({email:address,options:{emailRedirectTo:authRedirect(),shouldCreateUser:false}}));
          message(status,'Check your inbox for the sign-in link.');
        }
      });
    }
    form.addEventListener('submit',event=>{
      event.preventDefault();
      runAuth(async()=>{
        await checked(db.auth.signInWithPassword({email:email.value.trim(),password:password.value}));
        form.reset();
        if(!await checked(db.rpc('is_blog_owner')))message(status,'Publishing is reserved for the author account.',true);
      });
    });
    d.showModal();
  }
  async function ensureVisitor() {
    if(!db)throw new Error('Comments are being connected. Please come back soon.');
    if(user)return user;
    if(!config.guestInteractions){openLogin();throw new Error('Please sign in before joining the conversation.');}
    if(!guestRequest)guestRequest=(async()=>{const data=await checked(db.auth.signInAnonymously());user=data.user;return user;})().finally(()=>guestRequest=null);
    return guestRequest;
  }
  function heartIcon() {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d','M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z');svg.append(path);return svg;
  }
  function interactions(post,container) {
    container.querySelector('.blog-interactions')?.remove();
    const section=el('section',{class:'blog-interactions','aria-label':`Responses to ${post.title}`,'data-post-id':post.id});
    const row=el('div',{class:'blog-action-row'}),like=button('',async()=>{
      if(like.disabled)return;like.disabled=true;
      try{await ensureVisitor();await checked(db.rpc('blog_toggle_like',{target_post:post.id}));await refreshStats([post.id]);}
      catch(e){toast(problem(e));}finally{like.disabled=false;}
    },'blog-reaction');
    like.dataset.like=post.id;like.setAttribute('aria-pressed','false');like.setAttribute('aria-label','Like this post');
    like.append(heartIcon(),el('span',{'data-like-label':post.id},'Like'));
    const toggle=button('Comments',async()=>{
      comments.hidden=!comments.hidden;toggle.setAttribute('aria-expanded',String(!comments.hidden));
      if(!comments.hidden){expandedComments.add(post.id);await loadComments(post.id,comments);}
      else expandedComments.delete(post.id);
    },'blog-reaction');toggle.dataset.commentToggle=post.id;toggle.setAttribute('aria-expanded','false');
    const comments=el('div',{class:'blog-comments',hidden:true});comments.id=`comments-${post.id}`;toggle.setAttribute('aria-controls',comments.id);
    row.append(like,toggle);section.append(row,comments);container.append(section);
    if(expandedComments.has(post.id)){comments.hidden=false;toggle.setAttribute('aria-expanded','true');loadComments(post.id,comments);}
  }
  async function refreshStats(ids=[...document.querySelectorAll('[data-post-id]')].map(n=>n.dataset.postId)) {
    if(!db||!ids.length)return;
    try{
      const stats=await checked(db.rpc('blog_stats',{post_ids:[...new Set(ids)].slice(0,100)}));
      for(const s of stats||[]){
        document.querySelectorAll(`[data-like="${s.post_id}"]`).forEach(b=>{b.setAttribute('aria-pressed',String(s.liked));b.setAttribute('aria-label',s.liked?'Unlike this post':'Like this post');});
        document.querySelectorAll(`[data-like-label="${s.post_id}"]`).forEach(n=>n.textContent=`${s.likes} ${Number(s.likes)===1?'like':'likes'}`);
        document.querySelectorAll(`[data-comment-toggle="${s.post_id}"]`).forEach(n=>n.textContent=`${s.comments} ${Number(s.comments)===1?'comment':'comments'}`);
      }
    }catch{document.querySelectorAll('[data-like-label]').forEach(n=>n.textContent='Like');}
  }
  async function loadComments(id,root) {
    root.replaceChildren();const status=el('p',{class:'blog-status',role:'status'},'Loading comments…');root.append(status);
    if(!db){message(status,'Comments will open when publishing is connected.');return;}
    try{
      const comments=await checked(db.from('blog_comments').select('id,display_name,body,status,created_at').eq('post_id',id).order('created_at',{ascending:true}).limit(100));
      status.remove();
      if(!comments.length)root.append(el('p',{class:'blog-small'},'No comments yet. Leave the first note.'));
      for(const c of comments){
        const article=el('article',{class:'blog-comment','data-hidden':c.status==='hidden'}),head=el('header');
        head.append(el('strong',{},c.display_name),el('time',{datetime:c.created_at},when(c.created_at)));
        if(c.status==='hidden')head.append(el('span',{class:'blog-small'},'Hidden from visitors'));
        if(owner)head.append(button(c.status==='hidden'?'Restore':'Hide',async()=>{
          try{await checked(db.rpc('blog_moderate_comment',{comment_id:c.id,hide:c.status!=='hidden'}));await loadComments(id,root);await refreshStats([id]);}catch(e){toast(problem(e));}
        },'blog-link-button'));
        article.append(head,el('p',{},c.body));root.append(article);
      }
      const form=el('form',{class:'blog-comment-form'}),nameField=el('label',{class:'blog-field'},'Your name'),name=el('input',{class:'blog-input',required:true,maxlength:50,autocomplete:'nickname',placeholder:'How should your name appear?'});
      name.value=readLocal('youyou-comment-name')||'';nameField.append(name);
      const bodyField=el('label',{class:'blog-field'},'Leave a note'),body=el('textarea',{class:'blog-input',required:true,maxlength:2000,rows:3,placeholder:'What did this make you think about?'});bodyField.append(body);
      const trap=el('input',{type:'text',tabindex:-1,autocomplete:'off',hidden:true,name:'website'});
      const foot=el('div',{class:'blog-form-foot'}),send=el('button',{type:'submit',class:'blog-button'},'Post comment'),note=el('p',{class:'blog-small'},'Your name and comment will be public. Please keep personal details private.');
      foot.append(note,send);const error=el('p',{class:'blog-status',role:'status'});form.append(nameField,bodyField,trap,foot,error);
      form.addEventListener('submit',async event=>{
        event.preventDefault();if(trap.value)return;
        if(!name.value.trim()||!body.value.trim()){message(error,'Please add your name and a comment.',true);return;}
        send.disabled=true;
        try{const visitor=await ensureVisitor();await checked(db.from('blog_comments').insert({post_id:id,user_id:visitor.id,display_name:name.value.trim(),body:body.value.trim()}));
          writeLocal('youyou-comment-name',name.value.trim());await loadComments(id,root);await refreshStats([id]);toast('Your comment has been posted.');
        }catch(e){message(error,problem(e),true);send.disabled=false;}
      });root.append(form);
    }catch(e){message(status,problem(e),true);root.append(button('Try again',()=>loadComments(id,root),'blog-link-button'));}
  }

  function nativeEntries() {
    document.querySelectorAll('.page-entry[id],.project-card[data-blog-id]').forEach(article=>{
      const id=article.dataset.blogId || `${page}-${article.id}`;article.dataset.blogId=id;
      const prose=article.querySelector('.entry-prose') || article;
      entryTargets.set(id,{article,prose,original:prose.innerHTML});
    });
  }
  function applyNative(post,target) {
    if(post.status!=='published'&&!owner){target.article.hidden=true;return;}
    target.article.hidden=false;
    if(post.body_html!==null){
      const title=el(document.body.classList.contains('reading-page')?'h1':'h2',{'data-entry-title':''},post.title);
      target.prose.replaceChildren(title);
      const body=el('div',{class:'blog-prose'});renderHtml(body,post.body_html);target.prose.append(body);
    }
    if(document.body.classList.contains('reading-page'))document.title=`${post.title} — Youyou`;
    target.prose.querySelector('[data-native-edit]')?.remove();
    if(owner){const edit=button('Edit this entry',()=>openEditor(post),'blog-button blog-edit-action');edit.dataset.nativeEdit='';target.prose.prepend(edit);}
    if(post.status==='published')interactions(post,target.prose);
  }
  async function loadNative() {
    if(!entryTargets.size||!db)return;
    try{
      const data=await checked(db.from('blog_posts').select('*').in('id',[...entryTargets.keys()]));
      data.forEach(p=>{posts.set(p.id,p);applyNative(p,entryTargets.get(p.id));});
      if(data.length===1&&document.body.classList.contains('reading-page'))await updateReadingNavigation(data[0]);
      await refreshStats();
    }catch(e){toast('Live updates could not load. The saved portfolio entries are still available.');}
  }
  const postLink=p=>p.legacy_path ? `${p.id}.html` : `blog.html?post=${encodeURIComponent(p.id)}`;
  function wireEntrySelect(select){select.addEventListener('change',()=>{location.href=select.value;});}
  async function updateReadingNavigation(post){
    if(!db)return;
    let peers;
    try{peers=await checked(db.from('blog_posts').select('id,title,section,legacy_path,created_at').eq('section',post.section).eq('status','published').order('created_at',{ascending:true}).order('id',{ascending:true}));}
    catch{peers=[post];}
    let nav=document.querySelector('[data-reader-nav]');
    const staticOptions=[...nav?.querySelectorAll('[data-entry-select] option')||[]];
    if(staticOptions.length){
      const liveByPath=new Map(peers.map(peer=>[postLink(peer),peer]));
      const staticPeers=staticOptions
        .filter(option=>option.value.endsWith('.html'))
        .map(option=>liveByPath.get(option.value)||{
          id:option.value.slice(0,-5),
          title:option.textContent.replace(/^Week \d+ — /,''),
          legacy_path:option.value
        });
      const staticIds=new Set(staticPeers.map(peer=>peer.id));
      peers=[...staticPeers,...peers.filter(peer=>!staticIds.has(peer.id))];
    }
    if(!nav){nav=el('nav',{class:'reading-nav','aria-label':'Article navigation','data-reader-nav':''});document.querySelector('main').prepend(nav);}
    nav.hidden=false;nav.replaceChildren();
    nav.append(el('a',{class:'reading-back',href:collectionPages[post.section]||'blog.html'},collectionBack[post.section]||'All notes'));
    const field=el('label',{class:'reading-chooser'}),select=el('select',{class:'reading-select','data-entry-select':'','aria-label':'Choose an entry'});
    field.append(el('span',{class:'sr-only'},'Choose an entry'),select);
    const index=peers.findIndex(p=>p.id===post.id);
    if(index<0)peers.unshift({id:post.id,title:`Draft: ${post.title}`,section:post.section,legacy_path:post.legacy_path});
    for(const p of peers){
      const week=/(?:journal|reflections)-week-(\d+)$/.exec(p.id);
      const option=el('option',{value:postLink(p)},`${week?`Week ${week[1].padStart(2,'0')} — `:''}${p.title}`);
      option.selected=p.id===post.id;select.append(option);
    }
    wireEntrySelect(select);nav.append(field);
    const steps=el('div',{class:'reading-steps'});
    const neighbours=index<0?[]:[['Previous',index-1],['Next',index+1]].filter(([,i])=>peers[i]);
    neighbours.forEach(([label,i])=>steps.append(el('a',{class:'reading-step',href:postLink(peers[i])},label)));
    nav.append(steps);
    let footer=document.querySelector('[data-reading-footer]');
    if(!footer){footer=el('nav',{class:'reading-footer','aria-label':'Continue reading','data-reading-footer':''});document.querySelector('main').append(footer);}
    footer.replaceChildren();
    for(const [label,i] of neighbours){const a=el('a',{class:'reading-neighbour',href:postLink(peers[i])});a.append(el('span',{},`${label} entry`),el('strong',{},peers[i].title));footer.append(a);}
  }
  async function refreshCollectionCards(){
    if(!db)return;
    const cards=[...document.querySelectorAll('[data-static-post]')];if(!cards.length)return;
    try{
      const data=await checked(db.from('blog_posts').select('id,title,excerpt,legacy_path').in('id',cards.map(c=>c.dataset.staticPost)));
      for(const post of data){const card=cards.find(c=>c.dataset.staticPost===post.id);card.querySelector('[data-card-title]').textContent=post.title;if(post.excerpt)card.querySelector('[data-card-excerpt]').textContent=post.excerpt;}
    }catch{ /* The static collection remains readable when the service is unavailable. */ }
  }
  function feedItem(p,withInteractions=false) {
    const article=el('article',{class:'blog-feed-item'}),meta=el('div',{class:'blog-post-meta'});
    meta.append(el('span',{},labels[p.section]||'Notes'));
    if(p.legacy_path)meta.append(el('span',{},'From the portfolio'));
    else meta.append(el('time',{datetime:p.published_at||p.created_at},when(p.published_at||p.created_at)));
    const h=el('h2'),a=el('a',{href:postLink(p)},p.title);h.append(a);article.append(meta,h,el('p',{},p.excerpt));
    if(withInteractions)interactions(p,article);return article;
  }
  async function loadFeed(root,section='all',offset=0,append=false) {
    const requestId=(feedRequests.get(root)||0)+1;feedRequests.set(root,requestId);
    const list=root.querySelector('.blog-feed-list'),status=root.querySelector('.blog-feed-status'),more=root.querySelector('[data-load-more]');
    if(!append)list.replaceChildren();message(status,'Loading notes…');if(more)more.hidden=true;
    if(!db){message(status,'New notes will appear here soon. In the meantime, explore the Journal and Reflections.');return;}
    try{
      let q=db.from('blog_posts').select('id,title,section,excerpt,status,legacy_path,created_at,published_at').eq('status','published').order('published_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+11);
      if(section!=='all')q=q.eq('section',section);
      if(root.dataset.dynamicOnly)q=q.is('legacy_path',null);
      const data=await checked(q);if(feedRequests.get(root)!==requestId)return;
      data.forEach(p=>{posts.set(p.id,{...posts.get(p.id),...p});list.append(feedItem(p));});
      message(status,data.length?'':offset?'You’re all caught up.':'No notes in this collection yet.');
      if(root.dataset.dynamicOnly)root.hidden=!data.length&&!owner;
      if(more){more.hidden=data.length<12;more.onclick=()=>loadFeed(root,section,offset+12,true);}
    }catch(e){if(feedRequests.get(root)!==requestId)return;message(status,problem(e),true);status.append(' ',button('Try again',()=>loadFeed(root,section,offset,append),'blog-link-button'));}
  }
  async function loadSingle(id,root) {
    root.replaceChildren(el('p',{class:'blog-status',role:'status'},'Loading note…'));
    if(!db){root.replaceChildren(el('p',{class:'blog-empty'},'This note is not available yet.'));return;}
    try{
      const p=await checked(db.from('blog_posts').select('*').eq('id',id).maybeSingle());
      if(!p)throw new Error('This note is unavailable or has returned to drafts.');posts.set(p.id,p);
      if(p.legacy_path){location.replace(postLink(p));return;}
      root.replaceChildren();
      root.append(el('p',{class:'blog-small'},`${labels[p.section]} · ${when(p.published_at||p.created_at)}${p.status==='draft'?' · Draft':''}`),el('h1',{},p.title));
      if(owner)root.append(button('Edit post',()=>openEditor(p),'blog-button blog-edit-action'));
      const body=el('div',{class:'blog-prose'});renderHtml(body,p.body_html);root.append(body);
      if(p.status==='published'){interactions(p,root);await refreshStats([p.id]);}
      document.title=`${p.title} — Youyou`;
      await updateReadingNavigation(p);
    }catch(e){root.replaceChildren(el('h1',{},'A missing page'),el('p',{class:'blog-empty'},problem(e)),el('a',{class:'text-link',href:'blog.html'},'Back to all notes'));}
  }
  async function openManager() {
    if(!owner)return;
    const d=dialog('Posts & drafts','blog-composer'),main=el('div',{class:'blog-composer-main'});d.append(main);d.showModal();
    const status=el('p',{class:'blog-status',role:'status'},'Loading your posts…');main.append(status);
    if(preview&&!db){message(status,'This local preview is for the editor layout. Connect Supabase to manage real posts.');return;}
    try{
      const data=await checked(db.from('blog_posts').select('*').order('updated_at',{ascending:false}).limit(100));status.remove();
      if(!data.length)main.append(el('p',{class:'blog-empty'},'Your next idea can start here. Choose New post to begin.'));
      for(const p of data){
        posts.set(p.id,p);const row=el('div',{class:'blog-manage-row'}),name=el('div');
        name.append(el('strong',{},p.title),el('small',{},`${labels[p.section]} · ${p.status==='draft'?'Draft':'Published'} · ${when(p.updated_at)}`));
        const actions=el('div',{class:'blog-manage-actions'});actions.append(button('Edit',()=>{d.close();openEditor(p);},'blog-button'));
        actions.append(el('a',{href:postLink(p),class:'blog-link-button'},'View'));
        row.append(name,actions);main.append(row);
      }
    }catch(e){message(status,problem(e),true);}
  }

  async function openEditor(existing) {
    if(!owner)return;
    if(existing && !Object.hasOwn(existing,'body_html') && db){try{existing=await checked(db.from('blog_posts').select('*').eq('id',existing.id).single());}catch(e){toast(problem(e));return;}}
    let post=existing?{...existing}:{id:crypto.randomUUID(),title:'',section:page||'notes',body_html:'',status:'draft',excerpt:''};
    if(!labels[post.section])post.section='notes';
    const key=`youyou-draft-${existing?.id||'new'}`;
    let savedLocal;try{savedLocal=JSON.parse(readLocal(key)||'null');}catch{}
    let body=post.body_html||'';
    if(existing?.body_html===null&&entryTargets.has(post.id)){
      const box=document.createElement('div');box.innerHTML=entryTargets.get(post.id).original;
      box.querySelector('h1,h2')?.remove();box.querySelector('.reading-kicker')?.remove();body=box.innerHTML;
    } else if(existing?.body_html===null&&existing.legacy_path) {
      // An entry opened from the manager needs its original page before editing.
      const link=new URL(postLink(existing),location.href);link.searchParams.set('edit',existing.id);location.href=link.href;return;
    }
    const d=dialog(existing?'Edit your entry':'A new page in your world','blog-composer');
    const main=el('div',{class:'blog-composer-main'}),meta=el('div',{class:'blog-composer-meta'});
    const titleLabel=el('label',{class:'blog-field'},'Title'),title=el('input',{class:'blog-input blog-composer-title',maxlength:180,placeholder:'Give this page a title'});title.value=post.title;titleLabel.append(title);
    const sectionLabel=el('label',{class:'blog-field'},'Collection'),select=el('select',{class:'blog-input'});
    Object.entries(labels).forEach(([value,label])=>select.append(el('option',{value},label)));select.value=post.section;if(existing?.legacy_path)select.disabled=true;sectionLabel.append(select);meta.append(titleLabel,sectionLabel);
    const field=el('label',{class:'blog-field'},'Your writing');field.htmlFor='blog-writing';
    const formatting=el('div',{class:'blog-format-bar',role:'toolbar','aria-label':'Text formatting'}),editor=el('div',{class:'blog-editor',id:'blog-writing',contenteditable:true,role:'textbox','aria-multiline':true,'aria-label':'Your writing','data-placeholder':'A class note, a question, a small discovery…'});
    editor.innerHTML=clean(body);await hydrateMedia(editor).catch(()=>{});
    let selection;
    function remember(){const s=getSelection();if(s?.rangeCount&&editor.contains(s.anchorNode))selection=s.getRangeAt(0).cloneRange();}
    function restore(){editor.focus();if(selection){const s=getSelection();s.removeAllRanges();s.addRange(selection);}}
    editor.addEventListener('keyup',remember);editor.addEventListener('mouseup',remember);editor.addEventListener('input',()=>{remember();autosave();});
    const command=(name,value)=>{restore();document.execCommand(name,false,value);remember();autosave();};
    const formats=[['Bold','bold'],['Italic','italic'],['Heading','formatBlock','h2'],['Paragraph','formatBlock','p'],['List','insertUnorderedList'],['Quote','formatBlock','blockquote']];
    formats.forEach(([label,cmd,arg])=>{const b=button(label,()=>command(cmd,arg),'');b.addEventListener('mousedown',event=>event.preventDefault());formatting.append(b);});
    formatting.append(button('Link',()=>{
      remember();const linkDialog=dialog('Add a link');const form=el('form'),label=el('label',{class:'blog-field'},'Web address'),input=el('input',{class:'blog-input',type:'url',required:true,placeholder:'https://…'});label.append(input);
      form.append(label,el('button',{type:'submit',class:'blog-button primary'},'Insert link'));linkDialog.append(form);linkDialog.showModal();
      form.addEventListener('submit',event=>{event.preventDefault();try{const url=new URL(input.value);if(!['https:','http:'].includes(url.protocol))return;linkDialog.close();command('createLink',url.href);}catch{input.setCustomValidity('Please enter a valid website address.');input.reportValidity();}});
    },''));
    const file=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp,image/gif',hidden:true});
    const addImage=button('Add image',()=>{remember();file.click();},'');formatting.append(addImage);
    const footer=el('div',{class:'blog-composer-bottom'}),saveStatus=el('p',{class:'blog-small',role:'status'},'Only you can see unpublished writing.'),actions=el('div',{class:'blog-toolbar'});
    const save=button('Save draft',()=>savePost('draft')),publish=button(existing?.status==='published'?'Update post':'Publish post',()=>savePost('published'),'blog-button primary');
    if(existing?.legacy_path){save.hidden=true;saveStatus.textContent='Your original entry stays online until you update it.';}
    const previewButton=button('Preview',()=>{
      const isPreview=editor.contentEditable==='false';editor.contentEditable=String(isPreview);formatting.hidden=!isPreview;previewButton.textContent=isPreview?'Preview':'Keep writing';
    });actions.append(previewButton,save,publish);footer.append(saveStatus,actions);
    const error=el('p',{class:'blog-status',role:'status'});main.append(meta,field,formatting,editor,file,footer,error);d.append(main);
    let dirty=false,busy=false;
    activeEditor={dialog:d};
    function autosave(){dirty=true;clearTimeout(saveTimer);saveTimer=setTimeout(()=>{
      const ok=writeLocal(key,JSON.stringify({title:title.value,section:select.value,body:clean(editor.innerHTML),savedAt:Date.now()}));
      saveStatus.textContent=ok?'Draft saved on this device. Publish to share it.':'Keep this window open until you save or publish.';
    },700);}
    title.addEventListener('input',autosave);select.addEventListener('change',autosave);
    if(savedLocal){
      const recovery=el('div',{class:'blog-small'},'There is unfinished writing saved on this device. ');
      recovery.append(button('Restore it',()=>{title.value=savedLocal.title;select.value=savedLocal.section;editor.innerHTML=clean(savedLocal.body);hydrateMedia(editor).catch(()=>{});recovery.remove();dirty=true;},'blog-link-button'),document.createTextNode(' · '),button('Discard saved copy',()=>{writeLocal(key,null);recovery.remove();},'blog-link-button'));main.prepend(recovery);
    }
    async function ensureDraft(){
      if(post.updated_at)return;
      if(!db)throw new Error('This is a local editor preview. Publishing needs the database connection.');
      post=await checked(db.from('blog_posts').insert({id:post.id,title:title.value.trim()||'Untitled note',section:select.value,body_html:'',status:'draft'}).select().single());posts.set(post.id,post);
    }
    file.addEventListener('change',async()=>{
      const image=file.files?.[0];if(!image)return;
      if(!['image/jpeg','image/png','image/webp','image/gif'].includes(image.type)||image.size>config.maxImageBytes){message(error,'Choose a JPG, PNG, WebP or GIF image smaller than 6 MB.',true);file.value='';return;}
      const imageDialog=dialog('Describe your image');const form=el('form'),label=el('label',{class:'blog-field'},'Image description'),alt=el('input',{class:'blog-input',required:true,maxlength:300,placeholder:'A short description for readers who cannot see it'});label.append(alt);
      const upload=el('button',{type:'submit',class:'blog-button primary'},'Upload image'),uploadStatus=el('p',{class:'blog-status',role:'status'});form.append(label,upload,uploadStatus);imageDialog.append(form);imageDialog.showModal();
      form.addEventListener('submit',async event=>{
        event.preventDefault();upload.disabled=true;addImage.disabled=true;
        try{
          await ensureDraft();const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'}[image.type],path=`${post.id}/${crypto.randomUUID()}.${ext}`;
          await checked(db.storage.from(config.mediaBucket).upload(path,image,{contentType:image.type,cacheControl:'3600',upsert:false}));
          const signed=await checked(db.storage.from(config.mediaBucket).createSignedUrl(path,3600));
          const figure=el('figure'),img=el('img',{'data-media-path':path,alt:alt.value.trim(),src:signed.signedUrl});figure.append(img);
          imageDialog.close();restore();
          const s=getSelection();if(s?.rangeCount&&editor.contains(s.anchorNode)){const range=s.getRangeAt(0);range.deleteContents();range.insertNode(figure);range.setStartAfter(figure);range.collapse(true);s.removeAllRanges();s.addRange(range);}else editor.append(figure);
          editor.append(el('p',{},''));remember();autosave();message(error,'Image uploaded. Save or publish to keep it in this post.');
        }catch(e){message(uploadStatus,problem(e),true);upload.disabled=false;}finally{addImage.disabled=false;file.value='';}
      });
    });
    editor.addEventListener('paste',event=>{
      event.preventDefault();const data=event.clipboardData;if(!data)return;
      const html=data.getData('text/html');const plain=data.getData('text/plain');
      if(html)command('insertHTML',clean(html));else command('insertText',plain);
    });
    editor.addEventListener('drop',event=>event.preventDefault());
    async function savePost(status){
      if(busy)return;
      if(!title.value.trim()){message(error,'Give your post a title first.',true);title.focus();return;}
      const html=clean(editor.innerHTML),text=editor.textContent.trim();
      if(!text&&!editor.querySelector('img')){message(error,'Add some writing or an image before saving.',true);editor.focus();return;}
      if(new Blob([html]).size>2000000){message(error,'This post is too large. Add images using the image upload button.',true);return;}
      if(!db){message(error,'This is a local editor preview. No post has been published.',true);return;}
      busy=true;save.disabled=publish.disabled=true;message(error,status==='published'?'Publishing…':'Saving draft…');
      try{
        const values={title:title.value.trim(),section:select.value,body_html:html,excerpt:text.replace(/\s+/g,' ').slice(0,220),status};
        let result;
        if(post.updated_at){result=await checked(db.from('blog_posts').update(values).eq('id',post.id).eq('updated_at',post.updated_at).select());if(!result.length)throw new Error('This post changed in another window. Your draft is safe here. Reopen the latest version before updating.');result=result[0];}
        else result=await checked(db.from('blog_posts').insert({id:post.id,...values}).select().single());
        post=result;posts.set(post.id,post);clearTimeout(saveTimer);writeLocal(key,null);dirty=false;d.close();
        toast(status==='published'?'Your post is published.':'Draft saved. Only you can see it.');
        await reloadContent();
        if(!existing&&status==='published')location.href=postLink(post);
      }catch(e){message(error,problem(e),true);}finally{busy=false;save.disabled=publish.disabled=false;}
    }
    d.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
    d.addEventListener('close',()=>{clearTimeout(saveTimer);if(dirty)writeLocal(key,JSON.stringify({title:title.value,section:select.value,body:clean(editor.innerHTML),savedAt:Date.now()}));activeEditor=null;});
    d.showModal();title.focus();
  }

  async function reloadContent(){
    await loadNative();
    await refreshCollectionCards();
    const feed=document.querySelector('[data-blog-feed]');if(feed)await loadFeed(feed,feed.dataset.collection||'all');
    const single=document.querySelector('[data-blog-single]');if(single){const id=new URLSearchParams(location.search).get('post');if(id)await loadSingle(id,single);}
    const home=document.querySelector('[data-blog-home]');if(home&&db){
      try{const data=await checked(db.from('blog_posts').select('id,title,section,excerpt,status,legacy_path,created_at,published_at').eq('status','published').is('legacy_path',null).order('published_at',{ascending:false}).limit(2));home.hidden=!data.length;const list=home.querySelector('.blog-feed-list');list.replaceChildren();data.forEach(p=>list.append(feedItem(p)));}catch{home.hidden=true;}
    }
  }
  nativeEntries();
  document.querySelectorAll('[data-entry-select]').forEach(wireEntrySelect);
  document.querySelectorAll('[data-blog-filter]').forEach(b=>b.addEventListener('click',()=>{
    const feed=document.querySelector('[data-blog-feed]');feed.dataset.collection=b.dataset.blogFilter;
    document.querySelectorAll('[data-blog-filter]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));loadFeed(feed,b.dataset.blogFilter);
  }));
  const single=document.querySelector('[data-blog-single]'),isSingle=!!new URLSearchParams(location.search).get('post');
  if(single){single.hidden=!isSingle;document.querySelector('[data-blog-feed]').hidden=isSingle;document.querySelector('[data-blog-heading]').hidden=isSingle;document.body.classList.toggle('reading-page',isSingle);}
  if(preview){
    owner=true;showOwnerTools();document.body.prepend(el('p',{class:'blog-preview-note'},'Local editor preview — nothing you publish here is sent to the live website.'));
    for(const [id,target] of entryTargets){
      const p={id,title:target.prose.querySelector('h1,h2')?.textContent||'Portfolio entry',section:page,body_html:null,status:'published'};
      posts.set(id,p);applyNative(p,target);
    }
    await reloadContent();return;
  }
  if(!configured||!window.supabase){await reloadContent();return;}
  db=supabase.createClient(config.url,config.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
  let authRefresh;
  async function refreshAuth(session){
    user=session?.user||null;
    try{owner=!!(await checked(db.rpc('is_blog_owner')));}catch{owner=false;}
    if(preview)owner=true;showOwnerTools();
    if(owner)document.querySelectorAll('.blog-auth-dialog').forEach(d=>d.close());
    await reloadContent();
    const params=new URLSearchParams(location.search);
    if(params.has('desk')){
      if(owner){toast('Your writing desk is open.');params.delete('desk');history.replaceState(null,'',`${location.pathname}${params.size?'?'+params:''}${location.hash}`);}
      else if(user&&!user.is_anonymous)toast('This account can read and respond. Publishing is reserved for the author.');
    }
    if(owner&&params.has('edit')){
      const post=posts.get(params.get('edit'));params.delete('edit');
      history.replaceState(null,'',`${location.pathname}${params.size?'?'+params:''}${location.hash}`);
      if(post)openEditor(post);
    }
  }
  db.auth.onAuthStateChange((event,session)=>{
    if(event==='INITIAL_SESSION')return;
    if(event==='PASSWORD_RECOVERY'&&session?.user&&!session.user.is_anonymous)setTimeout(openPasswordRecovery,0);
    if(session?.user?.is_anonymous&&!owner){user=session.user;refreshStats();return;}
    clearTimeout(authRefresh);authRefresh=setTimeout(()=>refreshAuth(session),0);
  });
  try{const {session}=await checked(db.auth.getSession());await refreshAuth(session);}catch(e){toast(problem(e));await reloadContent();}
  addEventListener('pageshow',event=>{if(event.persisted)reloadContent();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!activeEditor)refreshStats();});
})();
