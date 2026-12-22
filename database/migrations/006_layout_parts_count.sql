-- "No. of layouts": how many equal layouts this layout's area is split into on the land view.
ALTER TABLE layouts ADD layouts_count INT NULL;
GO
ALTER TABLE layouts ADD CONSTRAINT ck_layouts_layouts_count CHECK (layouts_count BETWEEN 1 AND 50);
GO
