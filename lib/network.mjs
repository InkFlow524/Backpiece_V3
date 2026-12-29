import {actBusiness,viewBusiness,seedBusiness,registerBusiness,markRemindersRead,reminderNotifications} from './business.mjs'
import {actProjects,viewProjects,seedProjects} from './projects.mjs'
import {actSocial,viewSocial,newUser} from './social.mjs'
import {catalog,seedSocial} from './seed.mjs'

export async function seed(){
  const art=await catalog()
  const s=seedSocial(art)
  seedProjects(s)
  seedBusiness(s)
  for (const [i,studio] of s.studios.entries()) {
    studio.image=art.studio[i]?.src || ''
    if(i===1) studio.members.push({artist:'artist6',kind:'resident',scheduling:false})
  }
  s.catalogVersion=Object.values(art).flat().map(i=>i.src).join(',')
  return s
}

export function register(s,a){
  const user=newUser(a)
  if(s.users.some(u=>u.handle===user.handle)) throw Error('That handle is taken.')
  s.users.unshift(user)
  registerBusiness(s,user)
  return user
}
export function view(s,me){
  const data={...viewSocial(s,me),...viewProjects(s,me),...viewBusiness(s,me),me:me.id}
  data.notifications=[...reminderNotifications(s,me),...data.notifications].sort((a,b)=>b.created.localeCompare(a.created))
  return data
}
export function mutate(s,me,a){
  if(a.type.startsWith('project.'))return actProjects(s,me,a)
  if(a.type.startsWith('business.'))return actBusiness(s,me,a)
  if(a.type==='notifyRead'&&(!a.route||a.route==='workspace/reminders'))markRemindersRead(s,me)
  const result=actSocial(s,me,a)
  if(a.type==='editProfile'&&me.role==='studio'){
    const {name,location,bio}=me
    Object.assign(s.studios.find(st=>st.id===me.id),{name,location,bio})
  }
  return result
}

// Only typed image references in this viewer's projection count, never arbitrary
// copy (e.g. pasting another member's private media URL into a biography).
export function mediaVisible(data,src) {
  return data.users.some(u=>u.avatar===src||u.cover===src)
    ||data.posts.some(p=>p.image===src)
    ||data.studios.some(st=>st.image===src)
    ||data.messages.some(m=>m.image===src)
    ||data.projects.some(p=>p.image===src||p.materials.some(m=>m.image===src)||p.sessions.some(t=>t.image===src))
}
