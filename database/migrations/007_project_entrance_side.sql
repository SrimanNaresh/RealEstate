-- Side of the project land with the main entrance (N, E, S or W); NULL = the first road side of S, E, W, N.
ALTER TABLE projects ADD entrance_side NVARCHAR(1) NULL;
GO
ALTER TABLE projects ADD CONSTRAINT ck_projects_entrance_side CHECK (entrance_side IN ('N','E','S','W'));
GO
