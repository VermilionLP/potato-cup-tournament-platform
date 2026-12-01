// Logos uploaded to Liquipedia for TSS events (axsuck.tss_logos, migration
// 060; lib/tss/logos.js reads the pasted list).

export function TssLogoRepo(db) {
  return {
    /** The file names for a TSS logo (icon_name), or null. */
    async byIcon(icon) {
      if (!icon) return null;
      const r = await db.query(
        `SELECT image, imagedark FROM axsuck.tss_logos WHERE icon = $1 ORDER BY updated_at DESC LIMIT 1`,
        [String(icon)],
      );
      return r.rows[0]?.image ? r.rows[0] : null;
    },

    async list() {
      const r = await db.query(
        'SELECT image, imagedark, icon, tss_id, source, updated_at FROM axsuck.tss_logos ORDER BY updated_at DESC, image LIMIT 500',
      );
      return r.rows;
    },

    async save({ image, imagedark = '', icon = '', tssId = null, source = '', updatedBy = null }) {
      await db.query(
        `INSERT INTO axsuck.tss_logos (image, imagedark, icon, tss_id, source, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         ON CONFLICT (image) DO UPDATE
           SET imagedark = EXCLUDED.imagedark,
               -- a list read again without its TSS event keeps the logo found before
               icon = CASE WHEN EXCLUDED.icon = '' THEN axsuck.tss_logos.icon ELSE EXCLUDED.icon END,
               tss_id = COALESCE(EXCLUDED.tss_id, axsuck.tss_logos.tss_id),
               source = EXCLUDED.source, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [image, imagedark, icon, tssId, source, updatedBy],
      );
    },

    async remove(image) {
      const r = await db.query('DELETE FROM axsuck.tss_logos WHERE image = $1', [String(image)]);
      return r.rowCount > 0;
    },
  };
}
