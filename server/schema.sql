CREATE TABLE IF NOT EXISTS notes_meta (
  k VARCHAR(64) NOT NULL PRIMARY KEY,
  v VARCHAR(255) NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notes (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  summary VARCHAR(600) NOT NULL DEFAULT '',
  body MEDIUMTEXT NOT NULL,
  tags_json TEXT NOT NULL,
  visibility VARCHAR(16) NOT NULL DEFAULT 'private',
  pinned TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL,
  UNIQUE KEY uk_notes_title (title),
  KEY ix_notes_updated (pinned, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notes_media (
  name VARCHAR(64) NOT NULL PRIMARY KEY,
  mime VARCHAR(64) NOT NULL,
  size INT UNSIGNED NOT NULL,
  data LONGBLOB NOT NULL,
  created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Upgrade older deployments. Duplicate-column errors (1060) are ignored by the migration loop.
ALTER TABLE notes ADD COLUMN pinned TINYINT(1) NOT NULL DEFAULT 0 AFTER visibility;

ALTER TABLE notes ADD COLUMN notebook VARCHAR(120) NOT NULL DEFAULT '' AFTER title;
