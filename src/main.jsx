// Capture Microsoft's redirect response before Supabase or route startup reads the URL.
import './mioMicrosoftConnection.js'
import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import ClientPortal from './portal/ClientPortal.jsx'
import StaffClientView from './portal/StaffClientView.jsx'
import './portal/portal.css'
import MioCloudBoundary from './MioCloudBoundary.jsx'
import MioLeadAlerts from './MioLeadAlerts.jsx'
import MioLawPayAlerts from './MioLawPayAlerts.jsx'
const portalParams=new URLSearchParams(window.location.search)
const isClientPortal=portalParams.has('client-portal')
const isAgreement=portalParams.has('sign-agreement')
const isSigningDocument=portalParams.has('sign-document')
const SignDocument=lazy(()=>import('./signatures/SignDocument.jsx'))
const SignFeeAgreement=lazy(()=>import('./portal/SignFeeAgreement.jsx'))
const staffMatterId=portalParams.get('staff-matter')||''
// Download the workspace bundle while auth and saved-record verification run.
const appModule=isClientPortal||isAgreement||isSigningDocument?null:import('./App.jsx')
void appModule?.catch(()=>{})
const App=lazy(()=>appModule)
createRoot(document.getElementById('root')).render(<StrictMode>{isSigningDocument?<Suspense fallback={<p role="status">Opening your signing request…</p>}><SignDocument id={portalParams.get('sign-document')} signerId={portalParams.get('signer') || undefined} token={window.location.hash.slice(1)}/></Suspense>:isAgreement?<Suspense fallback={<p role="status">Opening your fee agreement…</p>}><SignFeeAgreement id={portalParams.get('sign-agreement')} token={window.location.hash.slice(1)}/></Suspense>:isClientPortal?(staffMatterId?<StaffClientView matterId={staffMatterId}/>:<ClientPortal/>):<MioCloudBoundary><Suspense fallback={<p>Loading Mio…</p>}><App /><div className="mio-alert-stack"><MioLeadAlerts /><MioLawPayAlerts /></div></Suspense></MioCloudBoundary>}</StrictMode>)
