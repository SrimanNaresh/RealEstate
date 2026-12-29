-- Plot numbers restart at 1 in each layout a layout is split into: "1" may be used once per part instead of once per layout record.
-- layout_part is NULL for plots saved without a part; they are in part 1, so the rule uses layout_part_no (NULL counted as 1).
-- No plot is renumbered: numbers already unique in the whole layout are also unique in each part.
ALTER TABLE plots ADD layout_part_no AS ISNULL(layout_part, 1) PERSISTED NOT NULL;
GO
ALTER TABLE plots DROP CONSTRAINT uq_plots_site;
ALTER TABLE plots ADD CONSTRAINT uq_plots_site UNIQUE (layout_id, layout_part_no, site_number);
GO
