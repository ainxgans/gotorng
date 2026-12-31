export interface User {
  id: number
  name: string
  email: string
}

export type Role = 'owner' | 'member'

export interface BoardSummary {
  id: number
  name: string
  lists: { name: string; cardCount: number }[]
  overdueCount: number
}

export interface WorkspaceSummary {
  id: number
  name: string
  role: Role
  members: { id: number; name: string }[]
  boards: BoardSummary[]
}

export interface Member extends User {
  role: Role
}

export interface WorkspaceDetail {
  id: number
  name: string
  role: Role
  members: Member[]
  inviteToken?: string // hanya untuk owner
}

export interface Invite {
  workspaceId: number
  workspaceName: string
  alreadyMember: boolean
}

export type Repeat = 'daily' | 'weekly' | 'monthly'

export interface BoardCard {
  id: number
  title: string
  assigneeIds: number[]
  labelIds: number[]
  priority: number | null // 1 rendah sampai 4 mendesak
  startDate: string | null // YYYY-MM-DD
  dueDate: string | null // YYYY-MM-DD
  coverId: number | null
  commentCount: number
  attachmentCount: number
  checkDone: number
  checkTotal: number
  hasDescription: boolean
  repeat: Repeat | null
}

export interface Label {
  id: number
  name: string
  color: string
}

export interface CheckItem {
  id: number
  text: string
  done: boolean
}

export interface CardFile {
  id: number
  name: string
  mime: string
  size: number
  userName: string
  createdAt: string
}

export interface BoardList {
  id: number
  name: string
  cards: BoardCard[]
}

export interface Board {
  id: number
  name: string
  workspaceId: number
  workspaceName: string
  role: Role
  members: { id: number; name: string }[]
  labels: Label[]
  templates: { id: number; title: string }[]
  lists: BoardList[]
}

export interface OnlineUser {
  id: number
  name: string
}

export interface Card {
  id: number
  boardId: number
  listId: number
  title: string
  description: string
  priority: number | null
  startDate: string | null
  dueDate: string | null
  coverId: number | null
  archived: boolean
  template: boolean // selalu bersama archived
  repeat: Repeat | null
  version: number
}

export interface CardComment {
  id: number
  userId: number
  userName: string
  body: string
  createdAt: string
  edited: boolean
}

export interface Activity {
  id: number
  kind: string
  data: { title?: string; fields?: string[]; from?: string; to?: string; name?: string; via?: string } | null
  userName: string
  createdAt: string
}

export interface ArchivedCard {
  id: number
  title: string
  listName: string
  archivedAt: string
}

export interface MyCard {
  id: number
  title: string
  priority: number | null
  startDate: string | null
  dueDate: string | null
  listName: string
  boardId: number
  boardName: string
  workspaceName: string
}

export interface FoundCard {
  id: number
  title: string
  snippet: string
  archived: boolean
  listName: string
  boardId: number
  boardName: string
}

export interface Notification {
  id: number
  kind: 'assigned' | 'mentioned' | 'commented' | 'due_soon' | 'overdue'
  actorId: number // 0 pada pengingat deadline
  actorName: string
  cardId: number
  cardTitle: string
  boardId: number
  boardName: string
  snippet: string
  createdAt: string
  read: boolean
  dueDate: string | null // hanya pada pengingat deadline
}

export interface Inbox {
  unread: number
  items: Notification[]
}

export interface CardDetail {
  card: Card
  assigneeIds: number[]
  labelIds: number[]
  checklist: CheckItem[]
  attachments: CardFile[]
  comments: CardComment[]
  activities: Activity[]
}
