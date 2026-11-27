/* Academic reports (Teacher / Administrator) – aggregated by the database views
     GET /api/v1/reports/summary?semester=1st    headline numbers for the Academic Reports page
     GET /api/v1/reports/courses?semester=1st    class average, best/lowest grade, pass/fail per course (v_course_report)
     GET /api/v1/reports/sections?semester=1st   average semester grade per section per course */
const express = require('express');
const { query } = require('../db');
const { authenticate, requireRole, STAFF } = require('../middleware/auth');
const { asyncHandler } = require('../utils/errors');
const { semesterFromKey, num } = require('../utils/grades');

const router = express.Router();
router.use(authenticate, requireRole(...STAFF));

const n = v => Number(v) || 0;

router.get('/summary', asyncHandler(async (req, res) => {
  const sem = semesterFromKey(req.query.semester || '1st');

  const [stu] = await query(
    `SELECT COUNT(*) AS total, SUM(status = 'Active') AS active, SUM(status = 'Pending') AS pending, SUM(status = 'Inactive') AS inactive FROM students`);
  const [crs] = await query('SELECT COUNT(*) AS total FROM courses');
  const [e] = await query(
    `SELECT COUNT(*) AS total, SUM(remarks = 'Passed') AS passed, SUM(remarks = 'Failed') AS failed,
            SUM(remarks = 'Incomplete') AS incomplete, SUM(remarks = 'Dropped') AS dropped,
            SUM(remarks = 'In progress') AS in_progress, SUM(remarks = 'Not graded') AS not_graded
     FROM v_semester_report WHERE school_term = ?`, [sem.term]);

  const passed = n(e.passed), failed = n(e.failed);
  res.json({
    semester: sem.key,
    students: { total: n(stu.total), active: n(stu.active), pending: n(stu.pending), inactive: n(stu.inactive) },
    courses: n(crs.total),
    entries: {
      total: n(e.total), passed, failed, incomplete: n(e.incomplete), dropped: n(e.dropped),
      inProgress: n(e.in_progress), notGraded: n(e.not_graded)
    },
    passRate: passed + failed ? Math.round((passed / (passed + failed)) * 100) : 0
  });
}));

router.get('/courses', asyncHandler(async (req, res) => {
  const sem = semesterFromKey(req.query.semester || '1st');
  const rows = await query('SELECT * FROM v_course_report WHERE school_term = ? ORDER BY course_code', [sem.term]);
  res.json(rows.map(r => ({
    courseCode: r.course_code, courseName: r.course_name, teacherName: r.teacher_name, semester: sem.key,
    classAverage: num(r.class_average), bestGrade: num(r.best_grade), lowestGrade: num(r.lowest_grade),
    passed: n(r.passed), failed: n(r.failed), incomplete: n(r.incomplete), dropped: n(r.dropped), inProgress: n(r.in_progress)
  })));
}));

router.get('/sections', asyncHandler(async (req, res) => {
  const sem = semesterFromKey(req.query.semester || '1st');
  const rows = await query(
    `SELECT section_name, course_code, ROUND(AVG(semester_grade), 2) AS average
     FROM v_semester_report WHERE school_term = ?
     GROUP BY section_name, course_code ORDER BY section_name, course_code`, [sem.term]);
  res.json(rows.map(r => ({ section: r.section_name, courseCode: r.course_code, average: num(r.average), semester: sem.key })));
}));

module.exports = router;
