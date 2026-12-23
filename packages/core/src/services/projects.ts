import { and, eq, inArray, isNotNull, or, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { ERROR_CODES, type ItemSharing } from '@dbstudio/shared';
import type { AppDb } from '../db/client.js';
import { projectMembers, projects, type ProjectRow } from '../db/schema.js';
import { HttpError } from '../errors.js';

/** A saved item table: every item has an owner and may be placed in one project. */
interface ItemTable {
  ownerId: PgColumn;
  projectId: PgColumn;
}

/** Who may see and edit saved items (queries, models, charts, dashboards, profiles). */
export class ProjectService {
  constructor(private readonly db: AppDb) {}

  /** Subquery: the projects this user owns or belongs to (with `editor`, may change). */
  ids(userId: string, editor = false) {
    return this.db
      .select({ id: projects.id })
      .from(projects)
      .leftJoin(
        projectMembers,
        and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)),
      )
      .where(
        or(
          eq(projects.ownerId, userId),
          editor ? eq(projectMembers.role, 'editor') : isNotNull(projectMembers.userId),
        ),
      );
  }

  canSee(table: ItemTable, userId: string): SQL {
    return or(eq(table.ownerId, userId), inArray(table.projectId, this.ids(userId)))!;
  }

  canEdit(table: ItemTable, userId: string): SQL {
    return or(eq(table.ownerId, userId), inArray(table.projectId, this.ids(userId, true)))!;
  }

  /** The sharing fields of items in a response. */
  async sharing(userId: string) {
    const editable = new Set((await this.ids(userId, true)).map((r) => r.id));
    return (row: { ownerId: string; projectId: string | null }): ItemSharing => {
      const mine = row.ownerId === userId;
      return {
        projectId: row.projectId,
        mine,
        canEdit: mine || Boolean(row.projectId && editable.has(row.projectId)),
      };
    };
  }

  async get(userId: string, id: string): Promise<ProjectRow> {
    const [row] = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), inArray(projects.id, this.ids(userId))));
    if (!row) throw new HttpError(404, ERROR_CODES.NOT_FOUND, 'Project not found');
    return row;
  }

  async own(userId: string, id: string): Promise<ProjectRow> {
    const row = await this.get(userId, id);
    if (row.ownerId !== userId)
      throw new HttpError(403, ERROR_CODES.FORBIDDEN, 'Only the project owner can do this');
    return row;
  }

  async assertEditor(userId: string, id: string): Promise<void> {
    await this.get(userId, id);
    const [row] = await this.db
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.id, id), inArray(projects.id, this.ids(userId, true))));
    if (!row)
      throw new HttpError(
        403,
        ERROR_CODES.FORBIDDEN,
        'You can view this project but not change it',
      );
  }
}
