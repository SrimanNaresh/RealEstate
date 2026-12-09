// Module / action permission catalogue (spec section 2).
export const ACTIONS = ['view', 'create', 'edit', 'approve', 'cancel', 'export', 'admin'];
export const MODULES = {
  projects: 'Projects', layouts: 'Layouts', plots: 'Plots', customers: 'Customers',
  enquiries: 'Enquiries', followups: 'Follow-ups', site_visits: 'Site visits', bookings: 'Bookings',
  registrations: 'Registrations', receipts: 'Receipts', refunds: 'Refunds', expenses: 'Expenses',
  brokers: 'Brokers', commissions: 'Commissions', employees: 'Employees', documents: 'Documents',
  reports: 'Reports', users: 'Users & roles', settings: 'Settings', subscription: 'Subscription', audit: 'Audit log',
};
export const ALL_PERMISSIONS = Object.keys(MODULES).flatMap(m => ACTIONS.map(a => `${m}.${a}`));

const pick = (mods, acts) => mods.flatMap(m => acts.map(a => `${m}.${a}`));
const SALES_MODS = ['customers', 'enquiries', 'followups', 'site_visits'];

export const ROLE_TEMPLATES = [
  { role_name: 'Company Admin', description: 'Promoter / owner - full access', data_scope: 'ALL', permissions: ALL_PERMISSIONS },
  {
    role_name: 'Manager', description: 'Manages projects, team, approvals and reports', data_scope: 'ALL',
    permissions: [
      ...pick(['projects', 'layouts', 'plots', ...SALES_MODS, 'bookings', 'registrations', 'documents', 'employees', 'brokers'], ['view', 'create', 'edit', 'approve', 'cancel', 'export']),
      ...pick(['receipts', 'refunds', 'expenses', 'commissions'], ['view', 'approve', 'export']),
      ...pick(['reports'], ['view', 'export']), 'audit.view', 'settings.view', 'subscription.view',
    ],
  },
  {
    role_name: 'Sales Executive', description: 'Assigned enquiries, follow-ups, visits and bookings', data_scope: 'ASSIGNED',
    permissions: [
      ...pick(SALES_MODS, ['view', 'create', 'edit']),
      'projects.view', 'layouts.view', 'plots.view', 'plots.edit', 'bookings.view', 'bookings.create',
      'brokers.view', 'employees.view', 'documents.view', 'documents.create', 'reports.view',
    ],
  },
  {
    role_name: 'Accounts User', description: 'Receipts, refunds, expenses and commission payments', data_scope: 'ALL',
    permissions: [
      ...pick(['receipts', 'refunds', 'expenses', 'commissions'], ['view', 'create', 'edit', 'cancel', 'export']),
      'customers.view', 'bookings.view', 'projects.view', 'layouts.view', 'plots.view', 'brokers.view', 'employees.view',
      'registrations.view', 'documents.view', 'documents.create', 'reports.view', 'reports.export',
    ],
  },
  {
    role_name: 'Broker', description: 'Restricted: own leads, bookings and commission statement', data_scope: 'OWN',
    permissions: ['enquiries.view', 'bookings.view', 'commissions.view', 'projects.view', 'plots.view', 'layouts.view'],
  },
];

export const DEFAULT_LEAD_SOURCES = ['Walk-in', 'Website', 'Social media', 'Advertisement', 'Employee', 'Broker', 'Customer referral', 'Other'];
export const DEFAULT_EXPENSE_CATEGORIES = ['Land development', 'Road work', 'Drainage', 'Electricity', 'Water', 'Advertisement', 'Legal / approval charges', 'Commission', 'Salary', 'Office expenses'];
export const DEFAULT_SETTINGS = {
  hold_duration_hours: '24',
  hold_extension_requires_approval: 'true',
  refund_requires_approval: 'true',
  expense_requires_approval: 'true',
  prefix_BOOKING: 'BK', prefix_RECEIPT: 'RC', prefix_REFUND: 'RF', prefix_EXPENSE: 'EX',
  prefix_ENQUIRY: 'EQ', prefix_CUSTOMER: 'CU', prefix_VISIT: 'SV', prefix_COMMISSION_PAYMENT: 'CP',
  prefix_EMPLOYEE: 'EMP', prefix_BROKER: 'BR',
  number_padding: '4',
};
