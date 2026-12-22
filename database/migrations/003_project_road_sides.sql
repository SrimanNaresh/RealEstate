-- Which sides of the project land touch a road: letters of N, E, S, W joined by commas, e.g. 'S' or 'N,E'.
ALTER TABLE projects ADD road_sides NVARCHAR(10) NULL;
GO
