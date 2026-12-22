-- Planned split of the project land into layouts, each with its own area and unit, as JSON:
-- [{ "name": "Layout 1", "area": 20000, "unit": "SQFT", "dir": "vertical" }, { "name": "Layout 2", "area": 50, "unit": "CENT", "dir": "horizontal" }]
ALTER TABLE projects ADD layout_plan NVARCHAR(MAX) NULL;
GO
