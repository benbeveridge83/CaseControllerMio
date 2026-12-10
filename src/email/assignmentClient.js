import { assignmentKey } from './assignmentModel.js'
export function createAssignmentClient(db,userId) {
 return {
  async load(){const out={};for(let i=0;;i+=500){const {data,error}=await db.from('mio_email_assignments').select('*').eq('user_id',userId).order('message_key').range(i,i+499);if(error)throw error;for(const row of data||[])out[row.message_key]=row;if((data||[]).length<500)return out}},
  async save(message,patch){const row={...patch,user_id:userId,message_key:assignmentKey(message),updated_at:new Date().toISOString()};const {data,error}=await db.from('mio_email_assignments').upsert(row,{onConflict:'user_id,message_key'}).select('*').single();if(error||!data)throw new Error('Could not save this email assignment. Your previous selection is unchanged.');return data},
 }
}
