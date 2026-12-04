function once(c,a,b,l){if(c.split(a).length!==2)throw Error('Mobile matters anchor changed: '+l);return c.replace(a,()=>b)}
export default function mobileMatters(){return{name:'mio-mobile-matters',enforce:'pre',transform(source,id){if(!id.split('?')[0].replaceAll('\\\\','/').endsWith('/src/App.jsx'))return null
let c=source
c=once(c,"      <section style={{ border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, marginBottom: 18, background: '#f8fafc' }}>","      <section className=\"mio-matter-billing-panel\" style={{ border: '1px solid #cbd5e1', borderRadius: 8, padding: 12, marginBottom: 18, background: '#f8fafc' }}>",'billing panel')
c=once(c,"        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>\n          <h2 style={{ margin: 0 }}>Matter Billing Review</h2>\n          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>","        <div className=\"mio-matter-billing-head\" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>\n          <h2 style={{ margin: 0 }}>Matter Billing Review</h2>\n          <div className=\"mio-matter-billing-actions\" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>",'billing head')
const start=c.indexOf("        {page === 'matters' && canOpenPage('matters') && (")
const end=c.indexOf("\n        {page === 'withdrawals'",start)
if(start<0||end<0)throw Error('Mobile matters page boundary changed')
let p=c.slice(start,end)
p=once(p,"          <>\n            <h1>Matters</h1>","          <section className=\"mio-matters-page\">\n            <div className=\"mio-page-title-row\">\n            <h1>Matters</h1>",'page title')
p=once(p,"            <button onClick={openAddMatterWindow} style={{ marginBottom: 20 }}>\n              Add Matter\n            </button>\n\n            {renderMatterBillingPanel()}","            <button onClick={openAddMatterWindow}>\n              Add Matter\n            </button>\n            </div>\n\n            {renderMatterBillingPanel()}",'title actions')
p=once(p,"            <div style={{ display: 'flex', gap: 10, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>","            <div className=\"mio-matter-toolbar\" style={{ display: 'flex', gap: 10, marginBottom: 12, alignItems: 'center', flexWrap: 'wrap' }}>",'toolbar')
p=once(p,"              <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>\n                Search matters:","              <label className=\"mio-matter-search\" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>\n                Search matters:",'search')
p=once(p,"            <div\n              ref={matterPageTopScrollRef}","            <div className=\"mio-matter-top-scroll\"\n              ref={matterPageTopScrollRef}",'top scroll')
p=once(p,"            <div ref={matterPageBodyScrollRef}","            <div className=\"mio-matter-table-scroll\" ref={matterPageBodyScrollRef}",'body scroll')
p=once(p,"          </>\n        )}","          </section>\n        )}",'page close')
c=c.slice(0,start)+p+c.slice(end)
return{code:c,map:null}}}}
