function once(c,a,b,l){if(c.split(a).length!==2)throw Error('Mobile calendar anchor changed: '+l);return c.replace(a,()=>b)}
export default function mobileCalendar(){return{name:'mio-mobile-calendar',enforce:'pre',transform(source,id){if(!id.split('?')[0].replaceAll('\\\\','/').endsWith('/src/App.jsx'))return null
let c=source
const start=c.indexOf("        {page === 'calendar' && canOpenPage('calendar') && (")
const end=c.indexOf("\n        {page === 'need_to_set'",start)
if(start<0||end<0)throw Error('Mobile calendar page boundary changed')
let p=c.slice(start,end)
p=once(p,"            <h1>Calendar</h1>","            <div className=\"mio-page-title-row\"><h1>Calendar</h1></div>",'title')
p=once(p,"            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, justifyContent: 'space-between', flexWrap: 'wrap' }}>","            <div className=\"mio-calendar-toolbar\" style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20, justifyContent: 'space-between', flexWrap: 'wrap' }}>",'toolbar')
p=once(p,"              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>","              <div className=\"mio-calendar-nav\" style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>",'navigation')
p=once(p,"                <h2 style={{ margin: '0 20px' }}>","                <h2 className=\"mio-calendar-period\" style={{ margin: '0 20px' }}>",'period')
p=once(p,"                <label>\n                  Filter by user:","                <label className=\"mio-calendar-user-filter\">\n                  Filter by user:",'user filter')
p=once(p,"              <div style={{ display: 'flex', alignItems: 'center', gap: 0 }}>\n                {[\n                  ['month', 'Month'],","              <div className=\"mio-calendar-view-tabs\" style={{ display: 'flex', alignItems: 'center', gap: 0 }}>\n                {[\n                  ['month', 'Month'],",'view tabs')
p=once(p,"            {calendarView !== 'eventLists' ? (\n              <table border=\"1\" cellPadding=\"6\" style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>","            {calendarView !== 'eventLists' ? (\n              <div className=\"mio-calendar-month-scroll\"><table className=\"mio-calendar-month\" border=\"1\" cellPadding=\"6\" style={{ borderCollapse: 'collapse', width: '100%', tableLayout: 'fixed' }}>",'month table')
p=once(p,"              </table>\n            ) : (","              </table></div>\n            ) : (",'month table close')
c=c.slice(0,start)+p+c.slice(end)
return{code:c,map:null}}}}
