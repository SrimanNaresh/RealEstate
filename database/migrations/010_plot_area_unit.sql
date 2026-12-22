-- The unit a plot was entered in on the plot form: SQFT (length × width) or CENT (no. of cents). Its area is always stored in sq.ft.
ALTER TABLE plots ADD area_unit NVARCHAR(10) NULL;
GO
