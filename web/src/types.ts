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

export interface BoardCard {
  id: number
  title: string
  assigneeId: number | null
  dueDate: string | null // YYYY-MM-DD
  commentCount: number
  hasDescription: boolean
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
  assigneeId: number | null
  dueDate: string | null
  version: number
}

export interface CardComment {
  id: number
  userId: number
  userName: string
  body: string
  createdAt: string
}

export interface Activity {
  id: number
  kind: string
  data: { title?: string; fields?: string[]; from?: string; to?: string } | null
  userName: string
  createdAt: string
}

export interface CardDetail {
  card: Card
  comments: CardComment[]
  activities: Activity[]
}
