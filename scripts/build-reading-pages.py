"""Build collection indexes and independent, readable portfolio entry pages.

The first run archives the original HTML in content/legacy-entries.json.
Subsequent runs use that source; live edits continue to come from Supabase.
"""
from pathlib import Path
from html.parser import HTMLParser
from html import escape, unescape
import json
import re

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'content/legacy-entries.json'
COLLECTIONS = {
    'journal': ('journal.html', 'Journal', 'All journal entries'),
    'reflections': ('reflections.html', 'Reflections', 'All reflections'),
    'projects': ('work.html', 'Projects', 'All projects'),
}
VOID = {'area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'}

class TopLevel(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=False)
        self.source = source
        self.offsets = [0]
        for line in source.splitlines(keepends=True):
            self.offsets.append(self.offsets[-1] + len(line))
        self.stack = []
        self.fragments = []
        self.current = None
        self.feed(source)

    def source_position(self):
        row,col = self.getpos()
        return self.offsets[row-1] + col

    def handle_starttag(self, tag, attrs):
        start = self.source_position()
        if not self.stack:
            self.current = (tag,dict(attrs),start)
        if tag in VOID:
            if not self.stack:
                self.fragments.append((*self.current[:2],self.source[start:start+len(self.get_starttag_text())]))
            return
        self.stack.append(tag)

    def handle_startendtag(self, tag, attrs):
        if not self.stack:
            start = self.source_position()
            self.fragments.append((tag,dict(attrs),self.source[start:start+len(self.get_starttag_text())]))

    def handle_endtag(self, tag):
        if tag not in self.stack:
            return
        index = len(self.stack)-1-self.stack[::-1].index(tag)
        self.stack = self.stack[:index]
        if not self.stack and self.current:
            end = self.source.find('>',self.source_position())+1
            self.fragments.append((*self.current[:2],self.source[self.current[2]:end]))
            self.current = None

def plain(value):
    return re.sub(r'\s+',' ',unescape(re.sub(r'<[^>]+>',' ',value))).strip()

def excerpt(value):
    text = plain(value)
    return text if len(text)<=210 else text[:210].rsplit(' ',1)[0]+'…'

def inner(value):
    return value[value.index('>')+1:value.rfind('</')]

if not SOURCE.exists():
    entries = []
    for section,(filename,_,_) in COLLECTIONS.items():
        html = (ROOT/filename).read_text()
        if section!='projects':
            for match in re.finditer(r'<article class="page-entry" id="([^"]+)"[^>]*>(.*?)</article>',html,re.S):
                anchor,body = match.groups()
                children = TopLevel(body).fragments
                meta = next(fragment for _,attrs,fragment in children if 'entry-meta' in attrs.get('class','').split())
                prose = next(fragment for _,attrs,fragment in children if 'entry-prose' in attrs.get('class','').split())
                note = next((fragment for _,attrs,fragment in children if 'entry-note' in attrs.get('class','').split()),'')
                title = plain(re.search(r'<h2>(.*?)</h2>',prose,re.S)[1])
                prose = re.sub(r'<h2>.*?</h2>','',inner(prose),count=1,flags=re.S)
                entries.append(dict(id=section+'-'+anchor,section=section,anchor=anchor,title=title,
                                    meta=meta,body=prose,note=note,excerpt=excerpt(re.search(r'<p>(.*?)</p>',prose,re.S)[1])))
        else:
            match = re.search(r'<article class="project-card"[^>]*>(.*?)</article>',html,re.S)
            body = match[1]
            title = plain(re.search(r'<h2>(.*?)</h2>',body,re.S)[1])
            body = re.sub(r'<h2>.*?</h2>','',body,count=1,flags=re.S)
            summary = re.search(r'<p class="project-summary">(.*?)</p>',body,re.S)
            entries.append(dict(id='project-portfolio',section=section,anchor='project-portfolio',title=title,
                                meta='<div class="entry-meta"><span>PROJECT 01</span><span>DIGITAL MEDIA</span></div>',
                                body=body,note='',excerpt=excerpt(summary[1] if summary else body)))
    assert len(entries)==11
    SOURCE.parent.mkdir(exist_ok=True)
    SOURCE.write_text(json.dumps(entries,ensure_ascii=False,indent=2)+'\n')
else:
    entries=json.loads(SOURCE.read_text())

base=(ROOT/'index.html').read_text()
head=base.split('</head>',1)[0]+'</head>'
theme=re.search(r'<script data-theme="observatory">.*?</script>',base,re.S)[0]
footer='<footer><span>MADE BY YOUYOU · DIGITAL MEDIA</span><a href="index.html">Back to the portfolio</a></footer>'

def navbar(section):
    links=[('blog.html','Notes','notes'),('journal.html','Journal','journal'),('reflections.html','Reflections','reflections'),('work.html','Projects','projects'),('index.html#about','About','about')]
    nav=''.join(f'<a href="{url}"'+(' aria-current="page"' if section==key else '')+f'>{label}</a>' for url,label,key in links)
    return '<header class="topbar"><a class="wordmark" href="index.html" aria-label="Youyou, home"><span class="wordmark-mark">Y</span><span>YOUYOU <small>DIGITAL MEDIA</small></span></a><nav aria-label="Main navigation">'+nav+'</nav></header>'

def entry_label(entry):
    return ('Week '+entry['anchor'].split('-')[-1].zfill(2)) if entry['section']!='projects' else 'Project'

def pager(current,group):
    index=group.index(current)
    parts=[]
    for label,pos in [('Previous entry',index-1),('Next entry',index+1)]:
        if 0<=pos<len(group):
            p=group[pos]
            parts.append(f'<a class="reading-neighbour" href="{p["id"]}.html"><span>{label}</span><strong>{escape(p["title"])}</strong></a>')
    return ''.join(parts)

for entry in entries:
    section=entry['section']
    filename,label,back=COLLECTIONS[section]
    group=[p for p in entries if p['section']==section]
    index=group.index(entry)
    options=''.join(f'<option value="{p["id"]}.html"'+(' selected' if p==entry else '')+f'>{entry_label(p)} — {escape(p["title"])}</option>' for p in group)
    steps=''.join(f'<a class="reading-step" href="{group[pos]["id"]}.html">{text}</a>' for text,pos in [('Previous',index-1),('Next',index+1)] if 0<=pos<len(group))
    nav=f'''<nav class="reading-nav" aria-label="Article navigation" data-reader-nav>
<a class="reading-back" href="{filename}">{back}</a><label class="reading-chooser"><span class="sr-only">Choose an entry</span><select class="reading-select" data-entry-select>{options}</select></label><div class="reading-steps">{steps}</div></nav>'''
    page_head=re.sub(r'<title>.*?</title>',f'<title>{escape(entry["title"])} — Youyou</title>',head,count=1)
    page_head=re.sub(r'<meta name="description" content="[^"]*" />',f'<meta name="description" content="{escape(entry["excerpt"],quote=True)}" />',page_head,count=1)
    aside='<aside class="reading-aside">'+entry['meta']+entry['note']+'</aside>'
    article=f'''<article class="page-entry" id="{entry['anchor']}" data-blog-id="{entry['id']}"><div class="entry-prose"><p class="reading-kicker">{escape(label)} · {entry_label(entry)}</p><h1 data-entry-title>{escape(entry['title'])}</h1>{entry['body']}</div>{aside}</article>'''
    page=page_head+f'<body class="reading-page" data-blog-section="{section}"><canvas id="constellation-sky" aria-hidden="true"></canvas><div class="site-shell">'+navbar(section)+'<main>'+nav+'<section class="page-content reading-content">'+article+'</section><nav class="reading-footer" aria-label="Continue reading" data-reading-footer>'+pager(entry,group)+'</nav></main>'+footer+'</div>'+theme+'</body></html>'
    (ROOT/(entry['id']+'.html')).write_text(page)

for section,(filename,label,_) in COLLECTIONS.items():
    html=(ROOT/filename).read_text()
    hero=re.search(r'<section class="subpage-hero">.*?</section>',html,re.S)[0]
    hero=re.sub(r'<div class="page-jump">.*?</div>','',hero,flags=re.S)
    group=[p for p in entries if p['section']==section]
    cards=[]
    for p in group:
        cards.append(f'''<article class="collection-entry" id="{p['anchor']}" data-static-post="{p['id']}"><a class="collection-entry-link" href="{p['id']}.html">{p['meta'].replace('class="entry-meta"','class="entry-meta" aria-hidden="true"')}<div class="collection-copy"><p class="collection-kicker">{entry_label(p)}</p><h2 data-card-title>{escape(p['title'])}</h2><p class="collection-excerpt" data-card-excerpt>{escape(p['excerpt'])}</p><span class="collection-read">Read entry</span></div></a></article>''')
    static='<section class="collection-grid" aria-label="'+label+' entries">'+''.join(cards)+'</section>'
    dynamic=f'''<section class="blog-feed collection-new" data-blog-feed data-dynamic-only="true" data-collection="{section}" hidden><h2>New in {label}</h2><div class="blog-feed-list"></div><p class="blog-status blog-feed-status" role="status"></p><button type="button" class="blog-button" data-load-more hidden>More posts</button></section>'''
    html=re.sub(r'<main>.*?</main>','<main>'+hero+static+dynamic+'</main>',html,count=1,flags=re.S)
    html=html.replace(f'<body data-blog-section="{section}">',f'<body class="collection-page" data-blog-section="{section}">')
    (ROOT/filename).write_text(html)

# Preserve old incoming week links while all visible navigation uses separate pages.
for name in ['index.html','journal.html','reflections.html','work.html','blog.html']+[p['id']+'.html' for p in entries]:
    path=ROOT/name
    html=path.read_text().replace('blog.css?v=1','blog.css?v=2').replace('blog.js?v=1','blog.js?v=2')
    html=re.sub(r'(journal|reflections)\.html#(week-[1-5])',r'\1-\2.html',html)
    path.write_text(html)
print(f'Built {len(entries)} independent entries and 3 collection indexes.')
