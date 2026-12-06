CREATE TABLE IF NOT EXISTS cards_v2_regional (
  edition VARCHAR(2) NOT NULL,
  id BIGINT NOT NULL,
  management_number VARCHAR(100) NOT NULL,
  code VARCHAR(100) NOT NULL,
  name VARCHAR(255) NOT NULL,
  listing JSON NOT NULL,
  detail JSON NOT NULL,
  PRIMARY KEY (edition, id)
);
