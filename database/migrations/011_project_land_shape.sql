-- The project's land by its four side measurements, as JSON: {"unit":"FT"|"M","n":..,"e":..,"s":..,"w":..,"d":..}
-- (North, East, South, West sides and the optional North-West to South-East diagonal). NULL = measured by total area only.
ALTER TABLE projects ADD land_shape NVARCHAR(400) NULL;
GO
