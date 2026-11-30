export type InvitationSummary = { id: string; expiresAt: number; revokedAt: number | null; maxUses: number; useCount: number; createdAt: number };
export function invitationStatus(invitation: InvitationSummary): string {
  return invitation.revokedAt !== null ? 'Revoked' : invitation.expiresAt <= Date.now() ? 'Expired' : invitation.useCount >= invitation.maxUses ? 'Used up' : 'Active';
}
