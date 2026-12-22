-- Tamil Nadu land record, approval and registration details on projects (all optional).
ALTER TABLE projects ADD
  landmark NVARCHAR(200) NULL,
  pincode NVARCHAR(10) NULL,
  map_url NVARCHAR(500) NULL,
  firka NVARCHAR(100) NULL,
  survey_type NVARCHAR(10) NULL CONSTRAINT ck_projects_survey_type CHECK (survey_type IN ('SF','TS')),
  ward_block NVARCHAR(100) NULL,
  patta_numbers NVARCHAR(500) NULL,
  land_classification NVARCHAR(30) NULL CONSTRAINT ck_projects_land_class CHECK (land_classification IN ('DRY','WET','NATHAM','MANAVARI','OTHER')),
  conversion_order_number NVARCHAR(100) NULL,
  conversion_order_date DATE NULL,
  rera_valid_until DATE NULL,
  sro_office NVARCHAR(150) NULL,
  registration_district NVARCHAR(100) NULL,
  guideline_value DECIMAL(18,2) NULL CONSTRAINT ck_projects_guideline CHECK (guideline_value >= 0),
  expected_completion_date DATE NULL;
GO
