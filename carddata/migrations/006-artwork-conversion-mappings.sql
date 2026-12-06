CREATE TABLE IF NOT EXISTS artwork_conversion_mappings (
  source_edition VARCHAR(2) NOT NULL,
  source_artwork_id BIGINT NOT NULL,
  target_edition VARCHAR(2) NOT NULL,
  target_artwork_id BIGINT NULL,
  status VARCHAR(16) NOT NULL,
  target_artwork_count INT NOT NULL,
  PRIMARY KEY (source_edition, target_edition, source_artwork_id)
);
