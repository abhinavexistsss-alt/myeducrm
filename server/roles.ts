/**
 * Who may do what. This table is the only place that decides it.
 * Every staff route must be listed here: a route without a line stops the server from starting, so nothing can be open by accident.
 * "own", "team" and "all" say whose students are meant. The database applies the same scopes again through row-level security.
 */
export type Role = 'counsellor' | 'lead' | 'manager'
type Reach = 'own' | 'team' | 'all' | 'yes' | null
export const ROLE_NAME: Record<Role, string> = { counsellor: 'Counsellor', lead: 'Team Lead', manager: 'Manager' }
const a = (name: string, counsellor: Reach, lead: Reach, manager: Reach) => ({ name, counsellor, lead, manager })
export const ACTIONS = {
  self: a('See own profile, notices and sign out', 'yes', 'yes', 'yes'),
  view: a('Open student records', 'own', 'team', 'all'),
  list: a('See lists, the pipeline and priority queues', 'own', 'team', 'all'),
  add: a('Add a walk-in or phone enquiry', 'yes', 'yes', 'yes'),
  bring: a('Bring in a list of students from a file', null, null, 'all'),
  claim: a('Take a waiting student nobody owns', 'yes', null, null),
  contact: a('Call or message a student', 'own', 'team', 'all'),
  record: a('Add notes, follow-ups, details and documents', 'own', 'team', 'all'),
  stage: a('Change a step or ask for help', 'own', 'team', 'all'),
  assign: a('Give a student to another counsellor', null, 'team', 'all'),
  oversee: a('See team workload, late work and results', null, 'team', 'all'),
  results: a('See own results', 'own', 'team', 'all'),
  pause: a('Pause or resume a counsellor', null, 'team', 'all'),
  ask: a('Use the AI on records they may open', 'own', 'team', 'all'),
  answers: a('Read approved answers', 'yes', 'yes', 'yes'),
  approve: a('Approve answers', null, 'yes', 'yes'),
  rules: a('Read automations and their history', null, 'team', 'all'),
  policy: a('Switch automations on or off', null, null, 'yes'),
  people: a('Invite staff, form teams, reset sign-ins', null, null, 'yes'),
  setup: a('Set up and activate the institution', null, null, 'yes'),
  channels: a('Connect and test WhatsApp, email, calls and SMS', null, null, 'yes'),
  ai: a('Choose, install and test the AI model', null, null, 'yes'),
  security: a('Devices, networks, access record and attack tests', null, null, 'yes'),
  practice: a('Practice office tools, never in a real institution', 'yes', 'yes', 'yes'),
} satisfies Record<string, { name: string } & Record<Role, Reach>>
export type Action = keyof typeof ACTIONS
export const may = (role: Role, action: Action) => ACTIONS[action][role] !== null
export const ROUTES: Record<string, Action> = {
  'GET /me': 'self', 'PATCH /me': 'self', 'POST /logout': 'self', 'GET /pulse': 'self', 'POST /notices/read': 'self', 'GET /roles': 'self',
  'POST /demo/role': 'practice', 'POST /demo/drill': 'security', 'GET /demo/target': 'practice', 'POST /demo/student-message': 'practice', 'POST /demo/call': 'practice',
  'GET /students': 'list', 'GET /students/named': 'list', 'GET /queue': 'list', 'GET /students/:id': 'view', 'GET /students/:id/stamp': 'view',
  'POST /students': 'add', 'POST /students/import': 'bring', 'GET /pool': 'claim', 'POST /pool/:id/claim': 'claim',
  'POST /students/:id/messages': 'contact', 'POST /students/:id/outcome': 'contact', 'GET /channels/state': 'self',
  'POST /students/:id/later': 'record', 'POST /students/:id/docs': 'record', 'POST /students/:id/notes': 'record', 'POST /loops/:id/close': 'record', 'DELETE /facts/:id': 'record',
  'PATCH /students/:id': 'stage', 'POST /team/move': 'assign',
  'POST /students/:id/copilot': 'ask', 'POST /copilot/finish': 'ask', 'POST /copilot/where': 'ask', 'POST /ai/jobs': 'ask', 'GET /ai/jobs/:id': 'ask', 'POST /ai/jobs/:id/decided': 'ask', 'GET /ai': 'ask',
  'GET /overview': 'oversee', 'POST /team/ask': 'oversee', 'POST /team/check-ins': 'oversee', 'GET /results': 'results', 'PATCH /team/:id': 'pause',
  'GET /automations': 'rules', 'GET /automations/:key': 'rules', 'PATCH /automations/:key': 'policy',
  'GET /answers': 'answers', 'POST /answers': 'approve',
  'POST /ai/choose': 'ai', 'POST /ai/install': 'ai', 'POST /ai/remove': 'ai', 'POST /ai/test': 'ai',
  'GET /channels': 'channels', 'POST /channels/:key/keys': 'channels', 'DELETE /channels/:key': 'channels', 'POST /channels/leads/address': 'channels', 'POST /channels/:key/check': 'channels', 'POST /channels/:key/settings': 'channels', 'POST /channels/:key/test': 'channels', 'POST /channels/gmail/connect': 'channels', 'POST /channels/gmail/sync': 'channels',
  'GET /people': 'people', 'POST /people': 'people', 'PATCH /people/:id': 'people', 'POST /people/:id/invite': 'people', 'POST /teams': 'people', 'PATCH /teams/:id': 'people',
  'GET /setup': 'setup', 'PATCH /setup': 'setup', 'POST /setup/activate': 'setup',
  'GET /security': 'security', 'GET /audit': 'security', 'GET /audit/verify': 'security', 'POST /devices/codes': 'security', 'POST /devices/:id/revoke': 'security', 'POST /networks': 'security', 'DELETE /networks/:id': 'security',
}
