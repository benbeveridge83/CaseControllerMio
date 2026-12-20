// Consistent synthetic Need to Set snapshot for the isolated testing branch.
// The matter/task ids below match the synthetic fixtures seeded by
// supabase/testing/02_synthetic_fixtures.sql and 03_staff_and_fixtures.sql, so
// the conversational agent works against REAL testing-branch matters instead of
// disconnected placeholder ids. No real client data is ever embedded here.

export const SYNTHETIC_MATTER_ALPHA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
export const SYNTHETIC_MATTER_BETA = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
export const SYNTHETIC_CLIENT = 'Synthetic Alpha Client'

// Synthetic recipient roles used to resolve email drafts without real contacts.
export function syntheticContacts() {
  return {
    client: 'synthetic.client@example.test',
    court: 'coordinator@courts.example.test',
    opposingCounsel: 'opposing.counsel@example.test',
  }
}

export function syntheticNeedToSetSnapshot() {
  return [
    {
      id: 'task-alpha-hearing',
      matterId: SYNTHETIC_MATTER_ALPHA,
      matterName: 'Synthetic Alpha Matter',
      clientName: SYNTHETIC_CLIENT,
      category: 'Temporary Orders',
      stage: 'Request dates',
      waitingOn: 'Court',
      currentStep: 'Email the court coordinator',
      latestUpdate: 'Asked the coordinator for available hearing dates',
      nextAction: 'Follow up with the court coordinator for dates',
      ageDays: 3,
      hasNewEmail: false,
    },
    {
      id: 'task-beta-setting',
      matterId: SYNTHETIC_MATTER_BETA,
      matterName: 'Synthetic Beta Matter',
      clientName: SYNTHETIC_CLIENT,
      category: 'Final Orders',
      stage: 'Confirm setting',
      waitingOn: 'Client',
      currentStep: 'Confirm hearing date with the client',
      latestUpdate: 'The court offered a hearing date',
      nextAction: 'Confirm the offered date with the client',
      ageDays: 1,
      hasNewEmail: true,
    },
  ]
}
