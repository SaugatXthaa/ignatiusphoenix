import re, sys

def b62(c):
    # packer alphabet: 0-9 = 0-9, a-z = 10-35, A-Z = 36-61
    if c.isdigit(): return int(c)
    if 'a' <= c <= 'z': return ord(c) - 87
    if 'A' <= c <= 'Z': return ord(c) - 29
    raise ValueError(c)

def e_str(c, a):
    # inverse of the packer's e(c) encoder
    out = ''
    while c:
        r = c % a
        out = (chr(r + 29) if r > 35 else ('0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'[r] if False else (str(r) if r < 10 else chr(87 + r) if r < 36 else chr(65 + r - 36)))) + out
        c //= a
    return out or '0'

def decode(p, a, c, k):
    # build token -> word map: token e(c) for c in 0..c-1 => k[c]
    m = {}
    for i, w in enumerate(k):
        m[e_str(i, a)] = w
    def repl(mo):
        return m.get(mo.group(0), mo.group(0))
    return re.sub(r'\b\w+\b', repl, p)

html = open('/tmp/ravok1.html', encoding='utf-8', errors='replace').read()
m = re.search(r"eval\(function\(p,a,c,k,e,d\).*?\}\)\('(.*)',\s*(\d+)\s*,\s*(\d+)\s*,\s*'(.*?)'\.split\('\|'\)", html, re.S)
payload, a, c, keys = m.group(1), int(m.group(2)), int(m.group(3)), m.group(4)
k = keys.split('|')
decoded = decode(payload, a, c, k)
decoded = decoded.replace('\\/', '/').replace("\\x", "\\u00")
print(decoded)
