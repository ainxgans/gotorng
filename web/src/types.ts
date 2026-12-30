export interface User {
  id: number
  name: string
  email: string
}

export type Role = 'owner' | 'member'

export interface WorkspaceSummary {
  id: number
  name: string
  role: Role
  boards: { id: number; name: string }[]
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
