-- InstaPilot AI Migration: 006_priority_and_image_gen.sql
-- Adds priority levels to personal planner items.

ALTER TABLE planner_items
  ADD COLUMN IF NOT EXISTS priority VARCHAR(16) NOT NULL DEFAULT 'medium';

ALTER TABLE planner_items DROP CONSTRAINT IF EXISTS planner_items_priority_check;
ALTER TABLE planner_items ADD CONSTRAINT planner_items_priority_check
  CHECK (priority IN ('high', 'medium', 'low'));
