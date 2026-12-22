-- Decorations placed on the project's site plan from the layout screen (JSON):
-- { roadWidthFt, arch: { widthFt, heightFt }, items: [{ id, type: park|drain|light, x, z, area, unit, lenFt, dir }] }
-- x / z: fractions of the land's side (west → east, north → south).
ALTER TABLE projects ADD site_features NVARCHAR(MAX) NULL;
GO
