-- =====================================================================
-- Real Estate Promoter Management SaaS - Initial schema (MS SQL Server)
-- Mirrors spec section 5 (adapted from PostgreSQL to SQL Server):
--   UUID  -> UNIQUEIDENTIFIER DEFAULT NEWSEQUENTIALID()
--   NUMERIC -> DECIMAL(18,2) for money, DECIMAL(18,4) for rates/area
--   TIMESTAMPTZ -> DATETIME2 (stored in UTC)
-- Batches are separated by GO; the migration runner splits on it.
-- =====================================================================

-- ---------- SaaS, identity and access ----------
CREATE TABLE subscription_plans (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  code NVARCHAR(40) NOT NULL UNIQUE,
  name NVARCHAR(100) NOT NULL,
  description NVARCHAR(500) NULL,
  price DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  billing_cycle NVARCHAR(20) NOT NULL DEFAULT 'MONTHLY',
  max_projects INT NULL, max_users INT NULL, max_plots INT NULL, max_storage_mb INT NULL,
  is_public BIT NOT NULL DEFAULT 1,
  is_active BIT NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE TABLE tenants (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  company_name NVARCHAR(200) NOT NULL,
  contact_person NVARCHAR(150) NULL,
  email NVARCHAR(200) NOT NULL,
  mobile NVARCHAR(20) NULL,
  address NVARCHAR(500) NULL, city NVARCHAR(100) NULL, state NVARCHAR(100) NULL, pincode NVARCHAR(10) NULL,
  gstin NVARCHAR(20) NULL,
  logo_file_id UNIQUEIDENTIFIER NULL,
  timezone NVARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata',
  currency NVARCHAR(10) NOT NULL DEFAULT 'INR',
  fy_start_month INT NOT NULL DEFAULT 4 CHECK (fy_start_month BETWEEN 1 AND 12),
  status NVARCHAR(20) NOT NULL DEFAULT 'TRIAL' CHECK (status IN ('TRIAL','ACTIVE','EXPIRED','SUSPENDED','CANCELLED')),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  updated_at DATETIME2 NULL
);
GO
CREATE TABLE subscriptions (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  plan_id UNIQUEIDENTIFIER NOT NULL REFERENCES subscription_plans(id),
  trial_start DATETIME2 NULL, trial_end DATETIME2 NULL,
  period_start DATETIME2 NULL, period_end DATETIME2 NULL,
  status NVARCHAR(20) NOT NULL CHECK (status IN ('TRIAL','ACTIVE','EXPIRED','SUSPENDED','CANCELLED')),
  is_current BIT NOT NULL DEFAULT 1,
  remarks NVARCHAR(500) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  created_by UNIQUEIDENTIFIER NULL
);
CREATE INDEX ix_subscriptions_tenant ON subscriptions(tenant_id, is_current);
GO
CREATE TABLE subscription_invoices (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  subscription_id UNIQUEIDENTIFIER NOT NULL REFERENCES subscriptions(id),
  invoice_number NVARCHAR(40) NOT NULL,
  amount DECIMAL(18,2) NOT NULL CHECK (amount >= 0),
  due_date DATE NOT NULL, paid_date DATE NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'DUE' CHECK (status IN ('DUE','PAID','CANCELLED')),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE TABLE users (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  email NVARCHAR(200) NOT NULL UNIQUE,
  password_hash NVARCHAR(200) NOT NULL,
  name NVARCHAR(150) NOT NULL,
  mobile NVARCHAR(20) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','LOCKED')),
  is_super_admin BIT NOT NULL DEFAULT 0,
  reset_token_hash NVARCHAR(200) NULL, reset_token_expiry DATETIME2 NULL,
  last_login_at DATETIME2 NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  updated_at DATETIME2 NULL
);
GO
CREATE TABLE tenant_users (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  user_id UNIQUEIDENTIFIER NOT NULL REFERENCES users(id),
  employee_id UNIQUEIDENTIFIER NULL,
  broker_id UNIQUEIDENTIFIER NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE','INVITED')),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT uq_tenant_users UNIQUE (tenant_id, user_id)
);
GO
CREATE TABLE roles (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  role_name NVARCHAR(100) NOT NULL,
  description NVARCHAR(300) NULL,
  is_system BIT NOT NULL DEFAULT 0,
  data_scope NVARCHAR(20) NOT NULL DEFAULT 'ALL' CHECK (data_scope IN ('ALL','ASSIGNED','OWN')),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  CONSTRAINT uq_roles UNIQUE (tenant_id, role_name)
);
GO
CREATE TABLE permissions (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  permission_key NVARCHAR(100) NOT NULL UNIQUE,
  module NVARCHAR(50) NOT NULL,
  action NVARCHAR(30) NOT NULL
);
GO
CREATE TABLE role_permissions (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  role_id UNIQUEIDENTIFIER NOT NULL REFERENCES roles(id),
  permission_id UNIQUEIDENTIFIER NOT NULL REFERENCES permissions(id),
  CONSTRAINT uq_role_permissions UNIQUE (role_id, permission_id)
);
GO
CREATE TABLE user_roles (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  user_id UNIQUEIDENTIFIER NOT NULL REFERENCES users(id),
  role_id UNIQUEIDENTIFIER NOT NULL REFERENCES roles(id),
  CONSTRAINT uq_user_roles UNIQUE (tenant_id, user_id, role_id)
);
GO
CREATE TABLE tenant_settings (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  setting_key NVARCHAR(100) NOT NULL,
  setting_value NVARCHAR(MAX) NULL,
  CONSTRAINT uq_tenant_settings UNIQUE (tenant_id, setting_key)
);
GO
CREATE TABLE platform_settings (
  setting_key NVARCHAR(100) NOT NULL PRIMARY KEY,
  setting_value NVARCHAR(MAX) NULL
);
GO
CREATE TABLE refresh_tokens (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  user_id UNIQUEIDENTIFIER NOT NULL REFERENCES users(id),
  tenant_id UNIQUEIDENTIFIER NULL,
  token_hash NVARCHAR(200) NOT NULL UNIQUE,
  expires_at DATETIME2 NOT NULL,
  revoked_at DATETIME2 NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ---------- Company, project and layout ----------
CREATE TABLE employees (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  employee_code NVARCHAR(30) NOT NULL,
  name NVARCHAR(150) NOT NULL,
  mobile NVARCHAR(20) NULL, email NVARCHAR(200) NULL,
  designation NVARCHAR(100) NULL,
  joining_date DATE NULL,
  address NVARCHAR(500) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_employees_code UNIQUE (tenant_id, employee_code)
);
GO
CREATE TABLE landowners (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  name NVARCHAR(150) NOT NULL,
  mobile NVARCHAR(20) NULL, address NVARCHAR(500) NULL, pan NVARCHAR(20) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL
);
GO
CREATE TABLE projects (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  project_code NVARCHAR(30) NOT NULL,
  name NVARCHAR(200) NOT NULL,
  project_type NVARCHAR(50) NULL,
  location NVARCHAR(300) NULL, village NVARCHAR(100) NULL, town NVARCHAR(100) NULL,
  district NVARCHAR(100) NULL, state NVARCHAR(100) NULL,
  survey_numbers NVARCHAR(500) NULL,
  total_area DECIMAL(18,4) NULL CHECK (total_area >= 0),
  area_unit NVARCHAR(20) NOT NULL DEFAULT 'ACRE',
  commencement_date DATE NULL,
  approval_authority NVARCHAR(150) NULL, approval_number NVARCHAR(100) NULL, approval_date DATE NULL,
  rera_number NVARCHAR(100) NULL, rera_date DATE NULL,
  description NVARCHAR(1000) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'PLANNING' CHECK (status IN ('PLANNING','ACTIVE','ON_HOLD','COMPLETED','CLOSED')),
  is_archived BIT NOT NULL DEFAULT 0,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_projects_code UNIQUE (tenant_id, project_code)
);
CREATE INDEX ix_projects_tenant_status ON projects(tenant_id, status);
GO
CREATE TABLE employee_projects (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  employee_id UNIQUEIDENTIFIER NOT NULL REFERENCES employees(id),
  project_id UNIQUEIDENTIFIER NOT NULL REFERENCES projects(id),
  CONSTRAINT uq_employee_projects UNIQUE (employee_id, project_id)
);
GO
CREATE TABLE project_landowners (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  project_id UNIQUEIDENTIFIER NOT NULL REFERENCES projects(id),
  landowner_id UNIQUEIDENTIFIER NOT NULL REFERENCES landowners(id),
  ownership_share DECIMAL(9,4) NULL CHECK (ownership_share > 0 AND ownership_share <= 100),
  CONSTRAINT uq_project_landowners UNIQUE (project_id, landowner_id)
);
GO
CREATE TABLE layouts (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  project_id UNIQUEIDENTIFIER NOT NULL REFERENCES projects(id),
  layout_code NVARCHAR(30) NOT NULL,
  name NVARCHAR(200) NOT NULL,
  total_area DECIMAL(18,4) NULL CHECK (total_area >= 0),
  saleable_area DECIMAL(18,4) NULL CHECK (saleable_area >= 0),
  road_area DECIMAL(18,4) NULL CHECK (road_area >= 0),
  park_area DECIMAL(18,4) NULL CHECK (park_area >= 0),
  common_area DECIMAL(18,4) NULL CHECK (common_area >= 0),
  area_unit NVARCHAR(20) NOT NULL DEFAULT 'SQFT',
  status NVARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','ARCHIVED')),
  current_version_id UNIQUEIDENTIFIER NULL,
  published_at DATETIME2 NULL,
  remarks NVARCHAR(1000) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_layouts_code UNIQUE (project_id, layout_code)
);
CREATE INDEX ix_layouts_tenant_project ON layouts(tenant_id, project_id);
GO

-- ---------- Documents and files (needed by layout versions) ----------
CREATE TABLE files (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  storage_key NVARCHAR(400) NOT NULL,
  filename NVARCHAR(300) NOT NULL,
  mime_type NVARCHAR(100) NOT NULL,
  file_size BIGINT NOT NULL DEFAULT 0 CHECK (file_size >= 0),
  status NVARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','UPLOADED','COMPLETE','DELETED')),
  uploaded_by UNIQUEIDENTIFIER NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX ix_files_tenant ON files(tenant_id, status);
GO
CREATE TABLE documents (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  file_id UNIQUEIDENTIFIER NOT NULL REFERENCES files(id),
  document_type NVARCHAR(60) NOT NULL,
  title NVARCHAR(300) NULL,
  remarks NVARCHAR(500) NULL,
  is_deleted BIT NOT NULL DEFAULT 0,
  uploaded_by UNIQUEIDENTIFIER NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX ix_documents_tenant ON documents(tenant_id, document_type);
GO
CREATE TABLE document_links (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  document_id UNIQUEIDENTIFIER NOT NULL REFERENCES documents(id),
  entity_type NVARCHAR(40) NOT NULL,
  entity_id UNIQUEIDENTIFIER NOT NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX ix_document_links_entity ON document_links(tenant_id, entity_type, entity_id);
GO
CREATE TABLE document_categories (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  entity_type NVARCHAR(40) NOT NULL,
  category_name NVARCHAR(100) NOT NULL,
  is_required BIT NOT NULL DEFAULT 0,
  CONSTRAINT uq_document_categories UNIQUE (tenant_id, entity_type, category_name)
);
GO
CREATE TABLE layout_versions (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  layout_id UNIQUEIDENTIFIER NOT NULL REFERENCES layouts(id),
  version_no INT NOT NULL,
  file_id UNIQUEIDENTIFIER NOT NULL REFERENCES files(id),          -- original upload (PDF/JPG/PNG), preserved
  render_file_id UNIQUEIDENTIFIER NULL REFERENCES files(id),       -- rendered page image for PDFs
  pdf_page INT NULL,
  image_width INT NULL, image_height INT NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED','SUPERSEDED')),
  remarks NVARCHAR(500) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_layout_versions UNIQUE (layout_id, version_no)
);
GO

-- ---------- Brokers (referenced by CRM and bookings) ----------
CREATE TABLE brokers (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  broker_code NVARCHAR(30) NOT NULL,
  name NVARCHAR(150) NOT NULL,
  mobile NVARCHAR(20) NULL, email NVARCHAR(200) NULL, address NVARCHAR(500) NULL,
  pan NVARCHAR(20) NULL, bank_name NVARCHAR(100) NULL, bank_account NVARCHAR(40) NULL, ifsc NVARCHAR(20) NULL,
  default_basis NVARCHAR(30) NULL CHECK (default_basis IN ('PCT_GROSS','PCT_NET','PCT_AGREED','FIXED_PER_PLOT','FIXED_PER_SQFT')),
  default_rate DECIMAL(18,4) NULL CHECK (default_rate >= 0),
  status NVARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_brokers_code UNIQUE (tenant_id, broker_code)
);
GO

-- ---------- Plots ----------
CREATE TABLE plots (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  project_id UNIQUEIDENTIFIER NOT NULL REFERENCES projects(id),
  layout_id UNIQUEIDENTIFIER NOT NULL REFERENCES layouts(id),
  site_number NVARCHAR(30) NOT NULL,
  survey_reference NVARCHAR(200) NULL,
  adjacent_plots NVARCHAR(200) NULL,
  length_ft DECIMAL(18,4) NULL CHECK (length_ft >= 0),
  width_ft DECIMAL(18,4) NULL CHECK (width_ft >= 0),
  area_sqft DECIMAL(18,4) NOT NULL CHECK (area_sqft >= 0),
  is_irregular BIT NOT NULL DEFAULT 0,
  dimensions_text NVARCHAR(300) NULL,
  facing NVARCHAR(20) NULL,
  road_width_ft DECIMAL(9,2) NULL CHECK (road_width_ft >= 0),
  plot_type NVARCHAR(20) NOT NULL DEFAULT 'REGULAR' CHECK (plot_type IN ('REGULAR','CORNER')),
  latitude DECIMAL(10,7) NULL, longitude DECIMAL(10,7) NULL,
  standard_rate DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK (standard_rate >= 0),
  special_rate DECIMAL(18,2) NULL CHECK (special_rate >= 0),
  status NVARCHAR(20) NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','UNDER_FOLLOWUP','HOLD','BOOKED','REGISTERED','BLOCKED','NOT_FOR_SALE')),
  remarks NVARCHAR(1000) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_plots_site UNIQUE (layout_id, site_number)
);
CREATE INDEX ix_plots_tenant_filters ON plots(tenant_id, project_id, layout_id, status);
GO
CREATE TABLE plot_boundaries (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  plot_id UNIQUEIDENTIFIER NOT NULL REFERENCES plots(id),
  layout_version_id UNIQUEIDENTIFIER NOT NULL REFERENCES layout_versions(id),
  polygon_json NVARCHAR(MAX) NOT NULL CHECK (ISJSON(polygon_json) = 1),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_plot_boundaries UNIQUE (layout_version_id, plot_id)
);
GO
CREATE TABLE plot_status_history (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  plot_id UNIQUEIDENTIFIER NOT NULL REFERENCES plots(id),
  old_status NVARCHAR(20) NULL, new_status NVARCHAR(20) NOT NULL,
  reason NVARCHAR(500) NULL,
  reference_type NVARCHAR(40) NULL, reference_id UNIQUEIDENTIFIER NULL,
  changed_by UNIQUEIDENTIFIER NULL,
  changed_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX ix_plot_status_history ON plot_status_history(plot_id, changed_at);
GO
CREATE TABLE plot_price_history (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  plot_id UNIQUEIDENTIFIER NOT NULL REFERENCES plots(id),
  old_rate DECIMAL(18,2) NULL, new_rate DECIMAL(18,2) NOT NULL,
  old_special_rate DECIMAL(18,2) NULL, new_special_rate DECIMAL(18,2) NULL,
  effective_date DATE NOT NULL,
  changed_by UNIQUEIDENTIFIER NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ---------- CRM ----------
CREATE TABLE customers (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  customer_code NVARCHAR(30) NOT NULL,
  name NVARCHAR(150) NOT NULL,
  mobile NVARCHAR(20) NOT NULL,
  alt_mobile NVARCHAR(20) NULL, whatsapp NVARCHAR(20) NULL, email NVARCHAR(200) NULL,
  address NVARCHAR(500) NULL, city NVARCHAR(100) NULL, state NVARCHAR(100) NULL, pincode NVARCHAR(10) NULL,
  customer_type NVARCHAR(30) NOT NULL DEFAULT 'INDIVIDUAL',
  pan NVARCHAR(20) NULL, id_proof_type NVARCHAR(40) NULL, id_proof_number NVARCHAR(60) NULL,
  notes NVARCHAR(2000) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_customers_code UNIQUE (tenant_id, customer_code)
);
CREATE INDEX ix_customers_mobile ON customers(tenant_id, mobile);
GO
CREATE TABLE lead_sources (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  source_name NVARCHAR(100) NOT NULL,
  is_active BIT NOT NULL DEFAULT 1,
  CONSTRAINT uq_lead_sources UNIQUE (tenant_id, source_name)
);
GO
CREATE TABLE enquiries (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  enquiry_number NVARCHAR(40) NOT NULL,
  enquiry_date DATE NOT NULL,
  customer_id UNIQUEIDENTIFIER NOT NULL REFERENCES customers(id),
  source_id UNIQUEIDENTIFIER NULL REFERENCES lead_sources(id),
  budget DECIMAL(18,2) NULL CHECK (budget >= 0),
  preferred_facing NVARCHAR(20) NULL,
  required_area DECIMAL(18,4) NULL CHECK (required_area >= 0),
  priority NVARCHAR(10) NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW','MEDIUM','HIGH','HOT')),
  assigned_employee_id UNIQUEIDENTIFIER NULL REFERENCES employees(id),
  broker_id UNIQUEIDENTIFIER NULL REFERENCES brokers(id),
  status NVARCHAR(20) NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','CONTACTED','INTERESTED','SITE_VISIT','NEGOTIATION','CONVERTED','LOST','CLOSED')),
  lost_reason NVARCHAR(500) NULL,
  remarks NVARCHAR(2000) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_enquiries_number UNIQUE (tenant_id, enquiry_number)
);
CREATE INDEX ix_enquiries_filters ON enquiries(tenant_id, status, assigned_employee_id);
CREATE INDEX ix_enquiries_customer ON enquiries(tenant_id, customer_id);
GO
CREATE TABLE enquiry_interests (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  enquiry_id UNIQUEIDENTIFIER NOT NULL REFERENCES enquiries(id),
  project_id UNIQUEIDENTIFIER NULL REFERENCES projects(id),
  layout_id UNIQUEIDENTIFIER NULL REFERENCES layouts(id),
  plot_id UNIQUEIDENTIFIER NULL REFERENCES plots(id),
  budget DECIMAL(18,2) NULL CHECK (budget >= 0),
  remarks NVARCHAR(500) NULL
);
CREATE INDEX ix_enquiry_interests_plot ON enquiry_interests(tenant_id, plot_id);
GO
CREATE TABLE enquiry_assignments (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  enquiry_id UNIQUEIDENTIFIER NOT NULL REFERENCES enquiries(id),
  employee_id UNIQUEIDENTIFIER NOT NULL REFERENCES employees(id),
  previous_employee_id UNIQUEIDENTIFIER NULL,
  assigned_from DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  assigned_to DATETIME2 NULL,
  remarks NVARCHAR(500) NULL,
  assigned_by UNIQUEIDENTIFIER NULL
);
GO
CREATE TABLE followups (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  enquiry_id UNIQUEIDENTIFIER NOT NULL REFERENCES enquiries(id),
  employee_id UNIQUEIDENTIFIER NULL REFERENCES employees(id),
  scheduled_at DATETIME2 NOT NULL,
  communication_mode NVARCHAR(20) NULL CHECK (communication_mode IN ('CALL','WHATSAPP','MEETING','VISIT','EMAIL','SMS','OTHER')),
  notes NVARCHAR(2000) NULL,
  customer_response NVARCHAR(1000) NULL,
  next_followup_at DATETIME2 NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','COMPLETED','CANCELLED')),
  completed_at DATETIME2 NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL
);
CREATE INDEX ix_followups_due ON followups(tenant_id, status, scheduled_at, employee_id);
CREATE INDEX ix_followups_next ON followups(tenant_id, next_followup_at);
GO
CREATE TABLE enquiry_status_history (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  enquiry_id UNIQUEIDENTIFIER NOT NULL REFERENCES enquiries(id),
  old_status NVARCHAR(20) NULL, new_status NVARCHAR(20) NOT NULL,
  remarks NVARCHAR(500) NULL,
  changed_by UNIQUEIDENTIFIER NULL,
  changed_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE TABLE site_visits (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  visit_number NVARCHAR(40) NOT NULL,
  enquiry_id UNIQUEIDENTIFIER NULL REFERENCES enquiries(id),
  customer_id UNIQUEIDENTIFIER NOT NULL REFERENCES customers(id),
  project_id UNIQUEIDENTIFIER NOT NULL REFERENCES projects(id),
  visit_date DATETIME2 NOT NULL,
  employee_id UNIQUEIDENTIFIER NULL REFERENCES employees(id),
  broker_id UNIQUEIDENTIFIER NULL REFERENCES brokers(id),
  status NVARCHAR(20) NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','COMPLETED','CANCELLED')),
  feedback NVARCHAR(2000) NULL,
  outcome NVARCHAR(30) NULL,
  quoted_price DECIMAL(18,2) NULL CHECK (quoted_price >= 0),
  next_action NVARCHAR(500) NULL,
  cancel_reason NVARCHAR(500) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_site_visits_number UNIQUE (tenant_id, visit_number)
);
CREATE INDEX ix_site_visits_filters ON site_visits(tenant_id, status, visit_date);
GO
CREATE TABLE site_visit_plots (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  site_visit_id UNIQUEIDENTIFIER NOT NULL REFERENCES site_visits(id),
  plot_id UNIQUEIDENTIFIER NOT NULL REFERENCES plots(id),
  CONSTRAINT uq_site_visit_plots UNIQUE (site_visit_id, plot_id)
);
GO
CREATE TABLE plot_holds (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  plot_id UNIQUEIDENTIFIER NOT NULL REFERENCES plots(id),
  enquiry_id UNIQUEIDENTIFIER NULL REFERENCES enquiries(id),
  customer_id UNIQUEIDENTIFIER NULL REFERENCES customers(id),
  hold_start DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  hold_expiry DATETIME2 NOT NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RELEASED','EXPIRED','CONVERTED')),
  previous_plot_status NVARCHAR(20) NULL,
  remarks NVARCHAR(500) NULL,
  created_by UNIQUEIDENTIFIER NULL,
  released_by UNIQUEIDENTIFIER NULL, released_at DATETIME2 NULL
);
-- Only one active hold per plot (spec 6.4) - database enforced.
CREATE UNIQUE INDEX ux_plot_holds_active ON plot_holds(plot_id) WHERE status = 'ACTIVE';
GO

-- ---------- Booking and registration ----------
CREATE TABLE bookings (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_number NVARCHAR(40) NOT NULL,
  booking_date DATE NOT NULL,
  customer_id UNIQUEIDENTIFIER NOT NULL REFERENCES customers(id),
  project_id UNIQUEIDENTIFIER NOT NULL REFERENCES projects(id),
  layout_id UNIQUEIDENTIFIER NOT NULL REFERENCES layouts(id),
  enquiry_id UNIQUEIDENTIFIER NULL REFERENCES enquiries(id),
  employee_id UNIQUEIDENTIFIER NULL REFERENCES employees(id),
  gross_amount DECIMAL(18,2) NOT NULL CHECK (gross_amount >= 0),
  discount DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  final_amount DECIMAL(18,2) NOT NULL CHECK (final_amount >= 0),
  status NVARCHAR(30) NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('DRAFT','BOOKED','AGREEMENT_COMPLETED','PARTIALLY_REGISTERED','REGISTERED','CANCELLATION_PENDING','CANCELLED')),
  remarks NVARCHAR(2000) NULL,
  idempotency_key NVARCHAR(100) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_bookings_number UNIQUE (tenant_id, booking_number),
  CONSTRAINT ck_bookings_amount CHECK (final_amount = gross_amount - discount)
);
CREATE INDEX ix_bookings_filters ON bookings(tenant_id, project_id, status, booking_date);
CREATE INDEX ix_bookings_customer ON bookings(tenant_id, customer_id);
CREATE UNIQUE INDEX ux_bookings_idem ON bookings(tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
GO
CREATE TABLE booking_plots (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  plot_id UNIQUEIDENTIFIER NOT NULL REFERENCES plots(id),
  agreed_area DECIMAL(18,4) NOT NULL CHECK (agreed_area > 0),
  rate DECIMAL(18,2) NOT NULL CHECK (rate >= 0),
  amount DECIMAL(18,2) NOT NULL CHECK (amount >= 0),
  is_active BIT NOT NULL DEFAULT 1,
  released_at DATETIME2 NULL
);
-- Plot has only one active allocation at a time (spec 5.9 / 5.10) - database enforced.
CREATE UNIQUE INDEX ux_booking_plots_active ON booking_plots(plot_id) WHERE is_active = 1;
CREATE INDEX ix_booking_plots_booking ON booking_plots(booking_id);
GO
CREATE TABLE booking_customers (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  customer_id UNIQUEIDENTIFIER NOT NULL REFERENCES customers(id),
  ownership_share DECIMAL(9,4) NOT NULL CHECK (ownership_share > 0 AND ownership_share <= 100),
  purchaser_type NVARCHAR(20) NOT NULL DEFAULT 'PRIMARY' CHECK (purchaser_type IN ('PRIMARY','JOINT')),
  CONSTRAINT uq_booking_customers UNIQUE (booking_id, customer_id)
);
GO
CREATE TABLE booking_brokers (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES brokers(id),
  commission_basis NVARCHAR(30) NOT NULL CHECK (commission_basis IN ('PCT_GROSS','PCT_NET','PCT_AGREED','FIXED_PER_PLOT','FIXED_PER_SQFT')),
  commission_rate DECIMAL(18,4) NOT NULL CHECK (commission_rate >= 0),
  share_percentage DECIMAL(9,4) NOT NULL DEFAULT 100 CHECK (share_percentage > 0 AND share_percentage <= 100),
  base_amount DECIMAL(18,2) NOT NULL DEFAULT 0,      -- snapshot of the commission base
  commission_amount DECIMAL(18,2) NOT NULL DEFAULT 0, -- snapshot of calculated commission
  CONSTRAINT uq_booking_brokers UNIQUE (booking_id, broker_id)
);
GO
CREATE TABLE booking_status_history (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  old_status NVARCHAR(30) NULL, new_status NVARCHAR(30) NOT NULL,
  remarks NVARCHAR(500) NULL,
  changed_by UNIQUEIDENTIFIER NULL,
  changed_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE TABLE booking_cancellations (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  reason NVARCHAR(1000) NOT NULL,
  cancellation_date DATE NOT NULL,
  deduction_amount DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK (deduction_amount >= 0),
  refund_amount DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  release_plots BIT NOT NULL DEFAULT 1,
  notes NVARCHAR(2000) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  requested_by UNIQUEIDENTIFIER NULL, requested_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  approved_by UNIQUEIDENTIFIER NULL, approved_at DATETIME2 NULL,
  decision_remarks NVARCHAR(1000) NULL
);
GO
CREATE TABLE booking_price_history (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  old_amount DECIMAL(18,2) NULL, new_amount DECIMAL(18,2) NOT NULL,
  old_discount DECIMAL(18,2) NULL, new_discount DECIMAL(18,2) NULL,
  reason NVARCHAR(500) NULL,
  approved_by UNIQUEIDENTIFIER NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE TABLE booking_terms (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL UNIQUE REFERENCES bookings(id),
  payment_terms NVARCHAR(2000) NULL,
  advance_amount DECIMAL(18,2) NULL CHECK (advance_amount >= 0),
  expected_registration_date DATE NULL
);
GO
CREATE TABLE agreements (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  agreement_number NVARCHAR(60) NOT NULL,
  agreement_date DATE NOT NULL,
  document_id UNIQUEIDENTIFIER NULL REFERENCES documents(id),
  remarks NVARCHAR(500) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL
);
GO
CREATE TABLE registrations (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  booking_plot_id UNIQUEIDENTIFIER NOT NULL REFERENCES booking_plots(id),
  registration_number NVARCHAR(60) NOT NULL,
  registration_date DATE NOT NULL,
  sro_name NVARCHAR(150) NOT NULL,
  deed_reference NVARCHAR(100) NULL,
  registration_value DECIMAL(18,2) NULL CHECK (registration_value >= 0),
  deed_document_id UNIQUEIDENTIFIER NULL REFERENCES documents(id),
  remarks NVARCHAR(1000) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_registrations_plot UNIQUE (booking_plot_id)
);
GO

-- ---------- Financial ----------
CREATE TABLE receipts (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  receipt_number NVARCHAR(40) NOT NULL,
  receipt_date DATE NOT NULL,
  customer_id UNIQUEIDENTIFIER NOT NULL REFERENCES customers(id),
  amount DECIMAL(18,2) NOT NULL CHECK (amount > 0),
  payment_mode NVARCHAR(20) NOT NULL CHECK (payment_mode IN ('CASH','UPI','NEFT_RTGS','IMPS','CHEQUE','BANK_TRANSFER','OTHER')),
  reference_number NVARCHAR(100) NULL,
  bank_name NVARCHAR(100) NULL,
  instrument_date DATE NULL,
  remarks NVARCHAR(1000) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'POSTED' CHECK (status IN ('DRAFT','POSTED','REVERSED')),
  reversal_reason NVARCHAR(500) NULL, reversed_at DATETIME2 NULL, reversed_by UNIQUEIDENTIFIER NULL,
  replaces_receipt_id UNIQUEIDENTIFIER NULL,
  idempotency_key NVARCHAR(100) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_receipts_number UNIQUE (tenant_id, receipt_number)
);
CREATE INDEX ix_receipts_filters ON receipts(tenant_id, customer_id, receipt_date, status);
CREATE UNIQUE INDEX ux_receipts_idem ON receipts(tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
GO
CREATE TABLE receipt_allocations (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  receipt_id UNIQUEIDENTIFIER NOT NULL REFERENCES receipts(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  allocated_amount DECIMAL(18,2) NOT NULL CHECK (allocated_amount > 0),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL
);
CREATE INDEX ix_receipt_allocations ON receipt_allocations(tenant_id, booking_id);
GO
CREATE TABLE refunds (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  refund_number NVARCHAR(40) NOT NULL,
  refund_date DATE NOT NULL,
  customer_id UNIQUEIDENTIFIER NOT NULL REFERENCES customers(id),
  receipt_id UNIQUEIDENTIFIER NULL REFERENCES receipts(id),
  booking_id UNIQUEIDENTIFIER NULL REFERENCES bookings(id),
  cancellation_id UNIQUEIDENTIFIER NULL REFERENCES booking_cancellations(id),
  amount DECIMAL(18,2) NOT NULL CHECK (amount > 0),
  payment_mode NVARCHAR(20) NULL,
  reference_number NVARCHAR(100) NULL,
  reason NVARCHAR(1000) NOT NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','APPROVED','PAID','REJECTED','REVERSED')),
  approved_by UNIQUEIDENTIFIER NULL, approved_at DATETIME2 NULL,
  paid_by UNIQUEIDENTIFIER NULL, paid_at DATETIME2 NULL,
  decision_remarks NVARCHAR(500) NULL,
  idempotency_key NVARCHAR(100) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_refunds_number UNIQUE (tenant_id, refund_number)
);
CREATE INDEX ix_refunds_booking ON refunds(tenant_id, booking_id, status);
GO
CREATE TABLE expense_categories (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  category_name NVARCHAR(100) NOT NULL,
  is_active BIT NOT NULL DEFAULT 1,
  CONSTRAINT uq_expense_categories UNIQUE (tenant_id, category_name)
);
GO
CREATE TABLE expenses (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  expense_number NVARCHAR(40) NOT NULL,
  expense_date DATE NOT NULL,
  project_id UNIQUEIDENTIFIER NULL REFERENCES projects(id),
  category_id UNIQUEIDENTIFIER NOT NULL REFERENCES expense_categories(id),
  payee NVARCHAR(200) NOT NULL,
  amount DECIMAL(18,2) NOT NULL CHECK (amount > 0),
  payment_mode NVARCHAR(20) NULL,
  reference_number NVARCHAR(100) NULL,
  remarks NVARCHAR(1000) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED','REVERSED')),
  approved_by UNIQUEIDENTIFIER NULL, approved_at DATETIME2 NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  updated_at DATETIME2 NULL, updated_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_expenses_number UNIQUE (tenant_id, expense_number)
);
CREATE INDEX ix_expenses_filters ON expenses(tenant_id, project_id, expense_date, status);
GO
CREATE TABLE commission_rules (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  project_id UNIQUEIDENTIFIER NULL REFERENCES projects(id),
  broker_id UNIQUEIDENTIFIER NULL REFERENCES brokers(id),
  calculation_type NVARCHAR(30) NOT NULL CHECK (calculation_type IN ('PCT_GROSS','PCT_NET','PCT_AGREED','FIXED_PER_PLOT','FIXED_PER_SQFT')),
  rate DECIMAL(18,4) NOT NULL CHECK (rate >= 0),
  is_active BIT NOT NULL DEFAULT 1,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL
);
GO
CREATE TABLE commission_payables (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  booking_broker_id UNIQUEIDENTIFIER NOT NULL UNIQUE REFERENCES booking_brokers(id),
  booking_id UNIQUEIDENTIFIER NOT NULL REFERENCES bookings(id),
  broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES brokers(id),
  amount DECIMAL(18,2) NOT NULL CHECK (amount >= 0),
  status NVARCHAR(20) NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('DRAFT','PENDING_APPROVAL','APPROVED','PARTIALLY_PAID','PAID','REVERSED')),
  approved_by UNIQUEIDENTIFIER NULL, approved_at DATETIME2 NULL,
  remarks NVARCHAR(500) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL
);
CREATE INDEX ix_commission_payables ON commission_payables(tenant_id, broker_id, status);
GO
CREATE TABLE commission_payments (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  payment_number NVARCHAR(40) NOT NULL,
  commission_payable_id UNIQUEIDENTIFIER NOT NULL REFERENCES commission_payables(id),
  broker_id UNIQUEIDENTIFIER NOT NULL REFERENCES brokers(id),
  amount DECIMAL(18,2) NOT NULL CHECK (amount > 0),
  payment_date DATE NOT NULL,
  payment_mode NVARCHAR(20) NULL,
  reference NVARCHAR(100) NULL,
  remarks NVARCHAR(500) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'POSTED' CHECK (status IN ('POSTED','REVERSED')),
  reversal_reason NVARCHAR(500) NULL, reversed_at DATETIME2 NULL, reversed_by UNIQUEIDENTIFIER NULL,
  idempotency_key NVARCHAR(100) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL,
  CONSTRAINT uq_commission_payments_number UNIQUE (tenant_id, payment_number)
);
CREATE UNIQUE INDEX ux_commission_payments_idem ON commission_payments(tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
GO
CREATE TABLE employee_incentives (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  employee_id UNIQUEIDENTIFIER NOT NULL REFERENCES employees(id),
  booking_id UNIQUEIDENTIFIER NULL REFERENCES bookings(id),
  amount DECIMAL(18,2) NOT NULL CHECK (amount >= 0),
  remarks NVARCHAR(500) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','PARTIALLY_PAID','PAID','REVERSED')),
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL
);
GO
CREATE TABLE incentive_payments (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  incentive_id UNIQUEIDENTIFIER NOT NULL REFERENCES employee_incentives(id),
  amount DECIMAL(18,2) NOT NULL CHECK (amount > 0),
  payment_date DATE NOT NULL,
  reference NVARCHAR(100) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), created_by UNIQUEIDENTIFIER NULL
);
GO

-- ---------- Audit and system ----------
CREATE TABLE audit_logs (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NULL,
  user_id UNIQUEIDENTIFIER NULL,
  action NVARCHAR(60) NOT NULL,
  entity_type NVARCHAR(60) NOT NULL,
  entity_id UNIQUEIDENTIFIER NULL,
  before_json NVARCHAR(MAX) NULL,
  after_json NVARCHAR(MAX) NULL,
  ip_address NVARCHAR(60) NULL,
  request_id NVARCHAR(60) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
CREATE INDEX ix_audit_logs ON audit_logs(tenant_id, created_at);
CREATE INDEX ix_audit_logs_entity ON audit_logs(tenant_id, entity_type, entity_id);
GO
CREATE TABLE notification_logs (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NULL,
  user_id UNIQUEIDENTIFIER NULL,
  notification_type NVARCHAR(60) NOT NULL,
  channel NVARCHAR(20) NOT NULL DEFAULT 'EMAIL',
  recipient NVARCHAR(200) NULL,
  subject NVARCHAR(300) NULL,
  status NVARCHAR(20) NOT NULL DEFAULT 'QUEUED',
  error NVARCHAR(1000) NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
CREATE TABLE document_sequences (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  tenant_id UNIQUEIDENTIFIER NOT NULL REFERENCES tenants(id),
  document_type NVARCHAR(40) NOT NULL,
  financial_year NVARCHAR(10) NOT NULL,
  next_number INT NOT NULL DEFAULT 1,
  CONSTRAINT uq_document_sequences UNIQUE (tenant_id, document_type, financial_year)
);
GO
CREATE TABLE login_logs (
  id UNIQUEIDENTIFIER NOT NULL DEFAULT NEWSEQUENTIALID() PRIMARY KEY,
  user_id UNIQUEIDENTIFIER NULL,
  tenant_id UNIQUEIDENTIFIER NULL,
  email NVARCHAR(200) NULL,
  success BIT NOT NULL,
  login_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
  ip_address NVARCHAR(60) NULL,
  user_agent NVARCHAR(400) NULL
);
GO
