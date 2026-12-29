-- Project creation: explicit approval states and parent deed / title-verification fields.
-- Existing projects remain valid; all new fields are nullable so older records need no backfill.
ALTER TABLE projects ADD
  approval_status NVARCHAR(30) NULL,
  conversion_status NVARCHAR(30) NULL,
  rera_applicability NVARCHAR(20) NULL,
  rera_status NVARCHAR(30) NULL,
  parent_document_type NVARCHAR(30) NULL,
  parent_document_number NVARCHAR(100) NULL,
  parent_registration_year SMALLINT NULL,
  parent_registration_date DATE NULL,
  registered_extent DECIMAL(18,4) NULL,
  registered_extent_unit NVARCHAR(20) NULL,
  registered_consideration_value DECIMAL(18,2) NULL,
  ec_status NVARCHAR(30) NULL,
  ec_period_from DATE NULL,
  ec_period_to DATE NULL,
  legal_verification_status NVARCHAR(30) NULL;
GO

ALTER TABLE projects ADD
  CONSTRAINT ck_projects_approval_status CHECK (approval_status IS NULL OR approval_status IN ('NOT_APPLIED','SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED','RETURNED','EXPIRED')),
  CONSTRAINT ck_projects_conversion_status CHECK (conversion_status IS NULL OR conversion_status IN ('NOT_REQUIRED','NOT_APPLIED','SUBMITTED','UNDER_REVIEW','APPROVED','REJECTED')),
  CONSTRAINT ck_projects_rera_applicability CHECK (rera_applicability IS NULL OR rera_applicability IN ('TO_BE_VERIFIED','APPLICABLE','NOT_APPLICABLE')),
  CONSTRAINT ck_projects_rera_status CHECK (rera_status IS NULL OR rera_status IN ('NOT_APPLIED','SUBMITTED','UNDER_REVIEW','REGISTERED','REJECTED','EXPIRED')),
  CONSTRAINT ck_projects_parent_document_type CHECK (parent_document_type IS NULL OR parent_document_type IN ('SALE_DEED','GIFT_DEED','PARTITION_DEED','SETTLEMENT_DEED','RELEASE_DEED','POWER_OF_ATTORNEY','OTHER')),
  CONSTRAINT ck_projects_parent_registration_year CHECK (parent_registration_year IS NULL OR parent_registration_year BETWEEN 1800 AND 2200),
  CONSTRAINT ck_projects_registered_extent CHECK (registered_extent IS NULL OR registered_extent >= 0),
  CONSTRAINT ck_projects_registered_extent_unit CHECK (registered_extent_unit IS NULL OR registered_extent_unit IN ('SQFT','SQM','CENT','ACRE','GROUND','HECTARE','ARE')),
  CONSTRAINT ck_projects_registered_consideration CHECK (registered_consideration_value IS NULL OR registered_consideration_value >= 0),
  CONSTRAINT ck_projects_ec_status CHECK (ec_status IS NULL OR ec_status IN ('NOT_AVAILABLE','REQUESTED','RECEIVED','VERIFIED_CLEAR','VERIFIED_WITH_ENTRIES','REVIEW_REQUIRED')),
  CONSTRAINT ck_projects_legal_verification CHECK (legal_verification_status IS NULL OR legal_verification_status IN ('NOT_STARTED','IN_PROGRESS','CLEARED','ISSUES_FOUND','REVIEW_REQUIRED'));
GO
