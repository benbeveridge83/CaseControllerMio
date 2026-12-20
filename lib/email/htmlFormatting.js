// Conservative formatting for user-authored mail and signatures. No active HTML or CSS URLs.
export function safeMailStyle(value='') {
 return value.split(';').map(part=>{const at=part.indexOf(':');if(at<0)return '';const key=part.slice(0,at).trim().toLowerCase(),v=part.slice(at+1).trim();
 const okay=(['color','background-color'].includes(key)&&/^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d.,% ]+\))$/i.test(v))||
 (['font-size','width','height','max-width','margin','margin-top','margin-bottom','padding','line-height'].includes(key)&&/^(?:\d{1,3}(?:\.\d+)?(?:px|pt|em|%)?|auto)(?:\s+\d{1,3}(?:px|pt|em|%)?){0,3}$/.test(v))||
 (key==='font-family'&&/^[\w ,'-]{1,100}$/.test(v))||(key==='font-weight'&&/^(normal|bold|[1-9]00)$/.test(v))||(key==='font-style'&&/^(normal|italic)$/.test(v))||
 (key==='text-decoration'&&/^(none|underline|line-through)$/.test(v))||(key==='text-align'&&/^(left|right|center|justify)$/.test(v))||(key==='display'&&/^(block|inline|inline-block)$/.test(v))||(key==='border-collapse'&&v==='collapse')||(key==='vertical-align'&&/^(top|middle|bottom)$/.test(v));
 return okay?`${key}:${v}`:''}).filter(Boolean).join(';')
}
export function attribute(token,name) {const match=token.match(new RegExp('(?:^|\\s)'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i'));return (match?.[1]??match?.[2]??match?.[3]??'').replace(/&(?:amp|quot|apos|lt|gt|#\d+|#x[\da-f]+);/gi,entity=>{const v=entity.toLowerCase();if(v==='&amp;')return '&';if(v==='&quot;')return '"';if(v==='&apos;')return "'";if(v==='&lt;')return '<';if(v==='&gt;')return '>';const n=parseInt(v.startsWith('&#x')?v.slice(3,-1):v.slice(2,-1),v.startsWith('&#x')?16:10);return Number.isFinite(n)&&n>=0&&n<=0x10ffff?String.fromCodePoint(n):''})}
