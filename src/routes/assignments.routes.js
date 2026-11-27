/* Assignments (activities) and who handed them in
     GET    /api/v1/assignments                                    list (?courseCode=)
     POST   /api/v1/assignments                                    post a new one (Teacher)
     PATCH  /api/v1/assignments/:id                                edit (Teacher)
     DELETE /api/v1/assignments/:id                                remove (Teacher)
     GET    /api/v1/submissions                                    submission status rows (students only see their own; ?studentId=)
     GET    /api/v1/assignments/:id/submissions                    everyone's status for one assignment (staff)
     PUT    /api/v1/assignments/:id/submissions/:studentId         set a student's status (Teacher) */
const express = require('express');
const config = require('../config');
const { query, withTransaction } = require('../db');
const { authenticate, requireRole, STAFF } = require('../middleware/auth');
const { asyncHandler, notFound, forbidden, badRequest, unprocessable } = require('../utils/errors');
const { str, oneOf, isoDate, bodyObject } = require('../utils/validate');
const { today, assignmentStatus, longDate } = require('../utils/dates');

const router = express.Router();
const SUBMISSION_STATUSES = ['Submitted', 'Late', 'Missing', 'Pending'];

const toAssignment = (r, ref) => ({
  id: r.assignment_id, title: r.title, description: r.description,
  courseCode: r.course_code, courseName: r.course_name,
  dueDate: r.due_date, status: assignmentStatus(r.due_date, ref),
  postedBy: r.posted_by_name || null, postedAt: r.posted_at
});

const ASSIGNMENT_SQL = `
  SELECT a.assignment_id, a.title, a.description, a.course_code, c.course_name, a.due_date, a.posted_at,
         t.full_name AS posted_by_name
  FROM assignments a
  JOIN courses c ON c.course_code = a.course_code
  LEFT JOIN teachers t ON t.teacher_id = a.posted_by`;

async function findAssignment(id) {
  const [row] = await query(`${ASSIGNMENT_SQL} WHERE a.assignment_id = ?`, [id]);
  return row ? toAssignment(row, today()) : null;
}

/* ---- GET /assignments --------------------------------------------------- */
router.get('/assignments', authenticate, asyncHandler(async (req, res) => {
  const ref = today();
  const where = [], params = [];
  if (req.query.courseCode) { where.push('a.course_code = ?'); params.push(req.query.courseCode); }

  /* Open assignments first (soonest due date first), then the closed ones */
  const rows = await query(
    `${ASSIGNMENT_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY (a.due_date < ?) ASC, a.due_date ASC, a.assignment_id ASC`,
    [...params, ref]);
  res.json(rows.map(r => toAssignment(r, ref)));
}));

/* ---- POST /assignments -------------------------------------------------- */
router.post('/assignments', authenticate, requireRole('Teacher'), asyncHandler(async (req, res) => {
  const body = bodyObject(req);
  const courseCode = str(body, 'courseCode', { max: 10 });
  const title = str(body, 'title', { min: 3, max: 150 });
  const description = str(body, 'description', { max: 2000, optional: true }) || null;
  const dueDate = isoDate(body, 'dueDate');

  const [course] = await query('SELECT course_code, teacher_id FROM courses WHERE course_code = ?', [courseCode]);
  if (!course) throw unprocessable('That course does not exist.', [{ field: 'courseCode', message: 'unknown course' }]);
  if (config.enforceCourseOwnership && course.teacher_id !== req.user.teacherId) {
    throw forbidden(`Only the teacher of ${courseCode} can post assignments for it.`);
  }

  const id = await withTransaction(async conn => {
    const [ins] = await conn.query(
      'INSERT INTO assignments (course_code, title, description, due_date, posted_by) VALUES (?, ?, ?, ?, ?)',
      [courseCode, title, description, dueDate, req.user.teacherId]);
    const newId = ins.insertId;

    /* Every enrolled student starts as "Pending" and gets a notification */
    await conn.query(
      `INSERT IGNORE INTO submissions (assignment_id, student_id)
       SELECT ?, e.student_id FROM enrollments e WHERE e.course_code = ? GROUP BY e.student_id`,
      [newId, courseCode]);
    await conn.query(
      `INSERT INTO notifications (user_id, type, title, message)
       SELECT DISTINCT st.user_id, 'Assignment', 'New assignment posted', ?
       FROM enrollments e JOIN students st ON st.student_id = e.student_id
       WHERE e.course_code = ? AND st.user_id IS NOT NULL`,
      [`${title} is due ${longDate(dueDate)}.`, courseCode]);
    return newId;
  });

  res.status(201).location(`/api/v1/assignments/${id}`).json(await findAssignment(id));
}));

/* ---- PATCH /assignments/:id --------------------------------------------- */
router.patch('/assignments/:id', authenticate, requireRole('Teacher'), asyncHandler(async (req, res) => {
  const body = bodyObject(req);
  const sets = [], params = [];

  const title = str(body, 'title', { min: 3, max: 150, optional: true });
  if (title !== undefined) { sets.push('title = ?'); params.push(title); }
  if (body.description !== undefined) { sets.push('description = ?'); params.push(str(body, 'description', { max: 2000, optional: true }) || null); }
  const dueDate = isoDate(body, 'dueDate', { optional: true });
  if (dueDate !== undefined) { sets.push('due_date = ?'); params.push(dueDate); }
  if (!sets.length) throw badRequest('Send at least one of: title, description, dueDate.');

  await query(`UPDATE assignments SET ${sets.join(', ')} WHERE assignment_id = ?`, [...params, req.params.id]);
  const updated = await findAssignment(req.params.id);
  if (!updated) throw notFound(`Assignment ${req.params.id} was not found.`);
  res.json(updated);
}));

/* ---- DELETE /assignments/:id -------------------------------------------- */
router.delete('/assignments/:id', authenticate, requireRole('Teacher'), asyncHandler(async (req, res) => {
  const result = await query('DELETE FROM assignments WHERE assignment_id = ?', [req.params.id]);   // submissions cascade
  if (!result.affectedRows) throw notFound(`Assignment ${req.params.id} was not found.`);
  res.status(204).end();
}));

/* ---- GET /submissions --------------------------------------------------- */
router.get('/submissions', authenticate, asyncHandler(async (req, res) => {
  let studentId = req.query.studentId;
  if (req.user.role === 'Student') {
    if (studentId && studentId !== req.user.studentId) throw forbidden('Students can only view their own submissions.');
    studentId = req.user.studentId;
    if (!studentId) return res.json([]);
  }
  const rows = await query(
    `SELECT assignment_id, student_id, status, submitted_at FROM submissions ${studentId ? 'WHERE student_id = ?' : ''}
     ORDER BY student_id, assignment_id`, studentId ? [studentId] : []);
  res.json(rows.map(r => ({ assignmentId: r.assignment_id, studentId: r.student_id, status: r.status, submittedAt: r.submitted_at })));
}));

/* ---- GET /assignments/:id/submissions ----------------------------------- */
router.get('/assignments/:id/submissions', authenticate, requireRole(...STAFF), asyncHandler(async (req, res) => {
  const assignment = await findAssignment(req.params.id);
  if (!assignment) throw notFound(`Assignment ${req.params.id} was not found.`);
  const rows = await query(
    `SELECT sb.student_id, st.full_name, sb.status, sb.submitted_at
     FROM submissions sb JOIN students st ON st.student_id = sb.student_id
     WHERE sb.assignment_id = ? ORDER BY sb.student_id`, [req.params.id]);
  res.json({
    assignment,
    submissions: rows.map(r => ({ studentId: r.student_id, studentName: r.full_name, status: r.status, submittedAt: r.submitted_at }))
  });
}));

/* ---- PUT /assignments/:id/submissions/:studentId ------------------------ */
router.put('/assignments/:id/submissions/:studentId', authenticate, requireRole('Teacher'), asyncHandler(async (req, res) => {
  const status = oneOf(bodyObject(req), 'status', SUBMISSION_STATUSES);
  const { id, studentId } = req.params;

  const [assignment] = await query('SELECT assignment_id FROM assignments WHERE assignment_id = ?', [id]);
  if (!assignment) throw notFound(`Assignment ${id} was not found.`);
  const [student] = await query('SELECT student_id FROM students WHERE student_id = ?', [studentId]);
  if (!student) throw notFound(`Student ${studentId} was not found.`);

  await query(
    `INSERT INTO submissions (assignment_id, student_id, status, submitted_at, updated_by)
     VALUES (?, ?, ?, IF(? IN ('Submitted','Late'), NOW(), NULL), ?)
     ON DUPLICATE KEY UPDATE
       status = VALUES(status),
       submitted_at = IF(VALUES(status) IN ('Submitted','Late'), COALESCE(submitted_at, NOW()), NULL),
       updated_by = VALUES(updated_by)`,
    [id, studentId, status, status, req.user.teacherId]);

  res.json({ assignmentId: Number(id), studentId, status });
}));

module.exports = router;
