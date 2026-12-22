-- Plot splitting from the final site plan.
-- layouts.plot_plan: how each part ("Layout 1", "Layout 2" … on the site plan) of the layout is split into plots, as JSON:
--   { "drainFt": 2, "parts": { "1": { "unit": "SQFT", "mode": "equal", "count": 40, "size": 1200, "frontFt": 30, "facing": "both", "rate": 1500 } },
--     "space": { "1": { "park": 2000, "common": 1500 } } }   (park / common area per part, in that part's unit)
-- plots.layout_part: which part of its layout a plot is in (1 when the layout is not split).
-- projects.space_plan: park / common area decided for the whole project, as JSON { "unit": "SQFT", "park": 5000, "common": 3000 }.
ALTER TABLE layouts ADD plot_plan NVARCHAR(MAX) NULL;
GO
ALTER TABLE plots ADD layout_part INT NULL;
GO
ALTER TABLE projects ADD space_plan NVARCHAR(MAX) NULL;
GO
