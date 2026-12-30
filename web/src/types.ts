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
