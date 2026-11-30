"""Exercise the deployed RLS boundary with the website's public key, no admin secret.

Creates one anonymous visitor, checks protected writes, then toggles its test like off.
No comments or posts are published by this test.
"""
import json, re, urllib.request, urllib.error
from pathlib import Path

root=Path(__file__).resolve().parents[1]
config=(root/'blog-config.js').read_text()
base=re.search(r"url: '([^']+)'",config)[1]
key=re.search(r"publishableKey: '([^']+)'",config)[1]

def request(path,method='GET',body=None,token=None,extra=None):
    headers={'apikey':key,'Content-Type':'application/json',**(extra or {})}
    if token:headers['Authorization']='Bearer '+token
    payload=json.dumps(body).encode() if body is not None else None
    req=urllib.request.Request(base+path,headers=headers,data=payload,method=method)
    try:
        with urllib.request.urlopen(req,timeout=20) as response:
            text=response.read().decode();return response.status,json.loads(text) if text else None
    except urllib.error.HTTPError as error:
        return error.code,json.loads(error.read().decode())

def passed(message):print('PASS',message)
status,rows=request('/rest/v1/blog_posts?select=id,status')
assert status==200 and len(rows)>=11 and all(r['status']=='published' for r in rows)
passed('Public readers see the existing published entries.')
status,role=request('/rest/v1/rpc/is_blog_owner','POST',{})
assert status==200 and role is False
passed('A public reader has no author privileges.')
status,guest=request('/auth/v1/signup','POST',{})
assert status==200 and guest.get('access_token'), (status,guest.get('msg',guest.get('message')))
token=guest['access_token']
status,role=request('/rest/v1/rpc/is_blog_owner','POST',{},token)
assert status==200 and role is False
passed('An anonymous visitor has no author privileges.')
status,result=request('/rest/v1/blog_posts','POST',{'id':'unauthorized-test-post','title':'Unauthorized test','section':'notes','body_html':'<p>Blocked</p>','status':'draft'},token)
assert status==403,(status,result)
passed('Visitors cannot insert a post.')
status,result=request('/rest/v1/blog_posts?id=eq.journal-week-1','PATCH',{'title':'Unauthorized overwrite'},token,{'Prefer':'return=representation'})
assert status==200 and result==[],(status,result)
passed('Visitors cannot change an existing entry.')
status,result=request('/rest/v1/rpc/blog_moderate_comment','POST',{'comment_id':'00000000-0000-4000-8000-000000000001','hide':True},token)
assert status>=400,(status,result)
passed('Visitors cannot moderate comments.')
status,result=request('/rest/v1/blog_likes','POST',{'post_id':'journal-week-1','user_id':guest['user']['id']},token)
assert status==403,(status,result)
passed('Likes cannot be inserted directly to bypass the controlled function.')
status,liked=request('/rest/v1/rpc/blog_toggle_like','POST',{'target_post':'journal-week-1'},token)
assert status==200 and liked is True,(status,liked)
try:
    status,stats=request('/rest/v1/rpc/blog_stats','POST',{'post_ids':['journal-week-1']},token)
    assert status==200 and stats[0]['liked'] is True and stats[0]['likes']>=1
    passed('A visitor can like a real published post and see the shared count.')
finally:
    status,liked=request('/rest/v1/rpc/blog_toggle_like','POST',{'target_post':'journal-week-1'},token)
    assert status==200 and liked is False
passed('The visitor can remove their like; test like was removed.')
status,result=request('/rest/v1/blog_comments','POST',{'post_id':'journal-week-1','user_id':'00000000-0000-4000-8000-000000000002','display_name':'Test','body':'Cannot impersonate another visitor.'},token)
assert status>=400
passed('A visitor cannot post as another user.')
status,result=request('/rest/v1/owner_emails?select=*',token=token)
assert status==404
passed('The private author allowlist is not exposed through the Data API.')
