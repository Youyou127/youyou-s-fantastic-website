"""Check preserved evidence and every static reading route after generation."""
from pathlib import Path
from html.parser import HTMLParser
import json
import re

ROOT=Path(__file__).resolve().parents[1]
entries=json.loads((ROOT/'content/legacy-entries.json').read_text())
assert len({entry['id'] for entry in entries})==len(entries)

class Links(HTMLParser):
    def __init__(self,text):
        super().__init__();self.links=[];self.h1=0;self.articles=0;self.feed_cards=0;self.ids=[];self.feed_links=[]
        self.feed(text)
    def handle_starttag(self,tag,attrs):
        attrs=dict(attrs)
        if tag=='a':self.links.append(attrs.get('href',''))
        if tag=='h1':self.h1+=1
        if tag=='article' and 'page-entry' in attrs.get('class','').split():self.articles+=1
        if tag=='article' and 'collection-entry' in attrs.get('class','').split():self.feed_cards+=1
        if attrs.get('id'):self.ids.append(attrs['id'])

for entry in entries:
    page=(ROOT/(entry['id']+'.html')).read_text()
    parser=Links(page)
    assert parser.articles==1,(entry['id'],'should contain exactly one full entry')
    assert parser.h1==1,(entry['id'],'should contain one page heading')
    original=re.sub(r'(journal|reflections)\.html#(week-[1-5])',r'\1-\2.html',entry['body'])
    assert original in page,(entry['id'],'original body or evidence changed')
    assert len(parser.ids)==len(set(parser.ids)),(entry['id'],'duplicate element IDs')
    assert 'data-reader-nav' in page and 'data-reading-footer' in page
    assert 'blog.js?v=2' in page
    for link in parser.links:
        if link.startswith(('http:','https:','mailto:','#')):continue
        target=link.split('?',1)[0].split('#',1)[0]
        assert (ROOT/target).exists(),(entry['id'],target)
for section,filename in [('journal','journal.html'),('reflections','reflections.html'),('projects','work.html')]:
    text=(ROOT/filename).read_text();parser=Links(text)
    assert parser.articles==0,filename+' still stacks complete entries'
    assert parser.feed_cards==sum(entry['section']==section for entry in entries)
    assert 'class="page-jump"' not in text
    for entry in entries:
        if entry['section']==section:assert f'href="{entry["id"]}.html"' in text
print(f'PASS: {len(entries)} separate entries preserve their complete bodies and evidence; all collection and neighbouring links resolve.')
