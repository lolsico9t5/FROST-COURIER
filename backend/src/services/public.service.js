const ROLE_OPTIONS = Object.freeze([
  {
    key: 'DONOR',
    name: 'Donor',
    description:
      'Register an account, create drop-off donations, track automatic shelter matching, and monitor handover progress.',
    canSelfRegister: true,
    loginAvailable: true,
  },
  {
    key: 'ADMIN',
    name: 'Admin',
    description:
      'Oversee platform operations, collection points, user onboarding, and system-wide donation activity.',
    canSelfRegister: false,
    loginAvailable: false,
  },
  {
    key: 'VOLUNTEER',
    name: 'Volunteer',
    description:
      'Claim matched donations, collect items from collection points, and transport them safely to assigned shelters.',
    canSelfRegister: false,
    loginAvailable: false,
  },
  {
    key: 'SHELTER',
    name: 'Shelter',
    description:
      'Publish item requirements, receive matched donations, and confirm final handovers upon delivery.',
    canSelfRegister: false,
    loginAvailable: false,
  },
]);

const WORKFLOW_STEPS = Object.freeze([
  {
    step: 1,
    status: 'PENDING',
    title: 'Create Donation',
    description:
      'Donor submits a drop-off donation request and receives an assigned collection point.',
  },
  {
    step: 2,
    status: 'RECEIVED',
    title: 'Collection Point Drop-off',
    description:
      'Donor drops off the donation at the assigned collection point and receipt is recorded.',
  },
  {
    step: 3,
    status: 'MATCHED',
    title: 'Automatic Shelter Matching',
    description:
      'System automatically matches received donations with active shelter requirements.',
  },
  {
    step: 4,
    status: 'IN_TRANSIT',
    title: 'Volunteer Transport',
    description:
      'A volunteer claims the matched donation and transports it from the collection point to the shelter.',
  },
  {
    step: 5,
    status: 'COMPLETED',
    title: 'Shelter Handover',
    description:
      'Shelter confirms receipt of the donation and completes the handover.',
  },
]);

/**
 * Returns public homepage information including platform summary,
 * workflow overview, and the four platform role options.
 */
export const getHomepageInfo = async () => {
  return {
    platform: {
      name: 'FrostCourier Donation Management Platform',
      tagline: 'Connecting donors, volunteers, and shelters through coordinated drop-off logistics.',
      donationMethod: 'DROP_OFF',
      note: 'All donations are dropped off by donors at assigned collection points; volunteers handle transport to shelters.',
    },
    roles: ROLE_OPTIONS,
    workflow: WORKFLOW_STEPS,
  };
};

/**
 * Returns the four available role options displayed on the public homepage.
 */
export const getRoleOptions = async () => {
  return ROLE_OPTIONS;
};
