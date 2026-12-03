import type { Installation, InstallationQuery } from '@slack/bolt';

/** Primary key shared by every installation store: (enterprise_id, team_id), '' when absent. */
export interface Key {
  enterpriseId: string;
  teamId: string;
}

/** Thrown when no installation matches; Bolt turns this into an authorization failure. */
export class InstallationNotFoundError extends Error {
  constructor(key: Key) {
    super(
      `No installation found for enterprise=${key.enterpriseId || '-'} team=${key.teamId || '-'}`,
    );
    this.name = 'InstallationNotFoundError';
  }
}

export function keyFromInstallation(installation: Installation): Key {
  if (installation.isEnterpriseInstall) {
    if (!installation.enterprise?.id) {
      throw new Error('Enterprise install is missing enterprise.id');
    }
    return { enterpriseId: installation.enterprise.id, teamId: '' };
  }
  if (!installation.team?.id) {
    throw new Error('Workspace install is missing team.id');
  }
  return { enterpriseId: installation.enterprise?.id ?? '', teamId: installation.team.id };
}

export function keyFromQuery(query: InstallationQuery<boolean>): Key {
  if (query.isEnterpriseInstall) {
    if (!query.enterpriseId) throw new Error('Enterprise query is missing enterpriseId');
    return { enterpriseId: query.enterpriseId, teamId: '' };
  }
  if (!query.teamId) throw new Error('Workspace query is missing teamId');
  return { enterpriseId: query.enterpriseId ?? '', teamId: query.teamId };
}
