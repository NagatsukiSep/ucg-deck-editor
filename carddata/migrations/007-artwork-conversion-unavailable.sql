-- Allow reviewed no-match entries with no target artwork.
ALTER TABLE artwork_conversion_mappings MODIFY COLUMN target_artwork_id BIGINT NULL;
