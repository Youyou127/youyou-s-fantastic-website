"""Add the shared blog layer without rewriting the existing portfolio content."""
from pathlib import Path
import re
from html import unescape
from html.parser import HTMLParser

ROOT = Path(__file__).resolve().parents[1]
if (ROOT / "content/legacy-entries.json").exists():
    raise SystemExit("Blog is already integrated. Use scripts/build-reading-pages.py for the current reading layout.")
SCRIPTS = '''<script defer src="vendor/dompurify-3.5.0.min.js"></script>
<script defer src="vendor/supabase-2.119.2.js"></script>
<script defer src="blog-config.js"></script>
<script defer src="blog.js?v=1"></script>'''

def plain(value):
    return re.sub(r'\s+', ' ', unescape(re.sub(r'<[^>]+>', ' ', value))).strip()

def quote(value):
    return "'" + value.replace("'", "''") + "'"

seeds = []
for filename,section in [('index.html',''),('journal.html','journal'),('reflections.html','reflections'),('work.html','projects')]:
    path = ROOT / filename
    html = path.read_text()
    if 'href="blog.css' not in html:
        html = html.replace('</head>', '<link rel="stylesheet" href="blog.css?v=1" />\n' + SCRIPTS + '\n</head>', 1)
    if '<a href="blog.html"' not in html:
        html = html.replace('<nav aria-label="Main navigation">','<nav aria-label="Main navigation"><a href="blog.html">Notes</a>',1)
    html = re.sub(r'<body(?: data-blog-section="[^"]*")?>', f'<body data-blog-section="{section}">', html, count=1)
    if section in ('journal','reflections'):
        for match in re.finditer(r'<article class="page-entry" id="([^"]+)".*?</article>',html,re.S):
            anchor,article = match.group(1),match.group(0)
            title = plain(re.search(r'<h2>(.*?)</h2>',article,re.S)[1])
            excerpt = plain(re.search(r'<p>(.*?)</p>',article,re.S)[1])[:220]
            seeds.append((section+'-'+anchor,title,section,excerpt,filename+'#'+anchor))
    if section=='projects':
        html=html.replace('<article class="project-card">','<article class="project-card" data-blog-id="project-portfolio">',1)
        title=plain(re.search(r'<article class="project-card".*?<h2>(.*?)</h2>',html,re.S)[1])
        seeds.append(('project-portfolio',title,'projects','My personal Digital Media portfolio: an evolving space for learning, reflection and creative work.','work.html'))
    if section and 'data-dynamic-only' not in html:
        addition=f'''<section class="blog-feed" data-blog-feed data-dynamic-only="true" data-collection="{section}" hidden>
<h2>New in {section.title()}</h2><div class="blog-feed-list"></div><p class="blog-status blog-feed-status" role="status"></p>
<button type="button" class="blog-button" data-load-more hidden>More posts</button></section>'''
        html=html.replace('</main>',addition+'</main>',1)
    if filename=='index.html' and 'data-blog-home' not in html:
        addition='''<section class="blog-home-notes" data-blog-home hidden><div class="section-heading"><h2>Notes from my world</h2><a class="text-link" href="blog.html">All notes</a></div><div class="blog-feed-list"></div></section>'''
        html=html.replace('<section class="intro-band"',addition+'<section class="intro-band"',1)
    path.write_text(html)

seed_sql='-- Existing portfolio entries are registered without replacing their HTML.\n'
for post_id,title,section,excerpt,path in seeds:
    seed_sql+='insert into public.blog_posts(id,title,section,excerpt,status,legacy_path,published_at) values ('
    seed_sql+=','.join(map(quote,[post_id,title,section,excerpt,'published',path]))+',now()) on conflict(id) do nothing;\n'
(ROOT/'database/seed.sql').write_text(seed_sql)

base=(ROOT/'index.html').read_text()
head=base.split('</head>',1)[0].replace('<title>A World I’m Making — Youyou</title>','<title>Notes from My World — Youyou</title>')+'</head>'
head=re.sub(r'<meta name="description" content="[^"]*" />','<meta name="description" content="Notes, new ideas and conversations from Youyou’s world of Digital Media." />',head)
theme=re.search(r'<script data-theme="observatory">.*?</script>',base,re.S)[0]
nav='''<header class="topbar"><a class="wordmark" href="index.html" aria-label="Youyou, home"><span class="wordmark-mark">Y</span><span>YOUYOU <small>DIGITAL MEDIA</small></span></a><nav aria-label="Main navigation"><a href="blog.html" aria-current="page">Notes</a><a href="journal.html">Journal</a><a href="reflections.html">Reflections</a><a href="work.html">Projects</a><a href="index.html#about">About</a></nav></header>'''
body='''<body data-blog-section="notes"><canvas id="constellation-sky" aria-hidden="true"></canvas><div class="site-shell">'''+nav+'''<main>
<section class="subpage-hero" data-blog-heading><p class="eyebrow"><span class="eyebrow-line"></span> A PERSONAL FIELD JOURNAL</p><h1>Notes from <em>my world.</em></h1><p class="hero-intro">Thoughts, experiments and small discoveries. A space to share what I’m making—and the questions that stay with me.</p></section>
<section class="blog-feed" data-blog-feed data-collection="all" aria-label="Published notes">
<div class="blog-feed-controls" aria-label="Filter notes by collection">
<button type="button" class="blog-filter" data-blog-filter="all" aria-pressed="true">All notes</button>
<button type="button" class="blog-filter" data-blog-filter="journal" aria-pressed="false">Journal</button>
<button type="button" class="blog-filter" data-blog-filter="reflections" aria-pressed="false">Reflections</button>
<button type="button" class="blog-filter" data-blog-filter="projects" aria-pressed="false">Projects</button>
<button type="button" class="blog-filter" data-blog-filter="notes" aria-pressed="false">Notes</button>
</div><div class="blog-feed-list"></div><p class="blog-status blog-feed-status" role="status">Loading notes…</p>
<button type="button" class="blog-button" data-load-more hidden>More posts</button>
<noscript><p>This page needs JavaScript for new posts and comments. The <a href="journal.html">Journal</a> and <a href="reflections.html">Reflections</a> can also be read without it.</p></noscript></section>
<article class="blog-single" data-blog-single hidden></article>
</main><footer><span>MADE BY YOUYOU · DIGITAL MEDIA</span><a href="index.html">Back to the portfolio</a></footer></div>'''+theme+'</body></html>'
(ROOT/'blog.html').write_text(head+'\n'+body)
print(f'Integrated shared blog controls into four pages; prepared {len(seeds)} existing posts.')
