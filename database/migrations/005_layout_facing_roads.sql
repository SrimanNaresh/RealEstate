-- Which way a layout faces (N, E, S, W) and which of its sides a road connects to (letters of N, E, S, W, e.g. 'S,E').
ALTER TABLE layouts ADD facing NVARCHAR(2) NULL, road_sides NVARCHAR(10) NULL;
GO
ALTER TABLE layouts ADD CONSTRAINT ck_layouts_facing CHECK (facing IN ('N','E','S','W'));
GO
