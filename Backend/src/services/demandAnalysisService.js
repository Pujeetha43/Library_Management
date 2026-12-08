import BookTitle from '../models/BookTitle.js'
import Circulation from '../models/Circulation.js'
import Reservation from '../models/Reservation.js'
import Student from '../models/Student.js'
import ApiError from '../utils/ApiError.js'
import { getSettings } from './settingsService.js'

const DAY_MS = 24 * 60 * 60 * 1000
const ACTIVE_RESERVATION_STATUSES = ['PENDING', 'READY_FOR_PICKUP']

export function classifyDemand({ borrowCount, totalCopies, availableCopies, pendingReservations }) {
  const demandPerCopy = totalCopies ? borrowCount / totalCopies : null
  const reservationPressure = totalCopies ? (pendingReservations / totalCopies) * 100 : null
  const stockPressure = availableCopies === 0 && (pendingReservations > 0 || borrowCount >= 5)
    || reservationPressure !== null && reservationPressure >= 100 && borrowCount >= 5

  return {
    demandPerCopy: demandPerCopy === null ? null : Number(demandPerCopy.toFixed(2)),
    reservationPressure: reservationPressure === null ? null : Number(reservationPressure.toFixed(1)),
    classification: stockPressure ? 'CRITICAL STOCK PRESSURE'
      : borrowCount >= 5 && demandPerCopy >= 2 ? 'HIGH DEMAND'
        : borrowCount > 0 ? 'MODERATE DEMAND' : 'LOW DEMAND',
    recommendation: stockPressure || borrowCount >= 5 && (pendingReservations > 0 || availableCopies <= 1),
  }
}

function addCalendarDays(value, days) {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

function localDate(value, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value)
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]))
  return `${values.year}-${values.month}-${values.day}`
}

function localMidnight(value, timezone) {
  const [year, month, day] = value.split('-').map(Number)
  const desired = Date.UTC(year, month - 1, day)
  let timestamp = desired
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(timestamp))
    const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, Number(part)]))
    const represented = Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second)
    const adjustment = desired - represented
    timestamp += adjustment
    if (!adjustment) break
  }
  return new Date(timestamp)
}

function getDateRange(query, timezone) {
  const today = localDate(new Date(), timezone)
  const endDate = query.to ? String(query.to).slice(0, 10) : today
  const datePattern = /^\d{4}-\d{2}-\d{2}$/
  if (!datePattern.test(endDate)) throw ApiError.badRequest('Choose a valid date range.')
  const fromDate = query.from
    ? String(query.from).slice(0, 10)
    : addCalendarDays(endDate, -(Math.min(365, Math.max(1, Number(query.days) || 30)) - 1))
  if (!datePattern.test(fromDate) || !datePattern.test(endDate)) {
    throw ApiError.badRequest('Choose a valid date range.')
  }
  const isCalendarDate = (value) => new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value
  if (!isCalendarDate(fromDate) || !isCalendarDate(endDate)) {
    throw ApiError.badRequest('Choose a valid date range.')
  }
  const start = datePattern.test(fromDate) ? localMidnight(fromDate, timezone) : new Date(NaN)
  const end = datePattern.test(endDate) ? new Date(localMidnight(addCalendarDays(endDate, 1), timezone).getTime() - 1) : new Date(NaN)
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end || endDate > today) {
    throw ApiError.badRequest('Choose a valid date range.')
  }
  const [startYear, startMonth, startDay] = fromDate.split('-').map(Number)
  const [endYear, endMonth, endDay] = endDate.split('-').map(Number)
  const days = Math.round((Date.UTC(endYear, endMonth - 1, endDay) - Date.UTC(startYear, startMonth - 1, startDay)) / DAY_MS) + 1
  return { start, end, days }
}

function groupByDateFormat(granularity) {
  return granularity === 'monthly' ? '%Y-%m'
    : granularity === 'weekly' ? '%G-W%V'
      : '%Y-%m-%d'
}

export async function demandAnalysis(query = {}) {
  const settings = await getSettings()
  const timezone = settings.timezone || 'UTC'
  const { start, end, days } = getDateRange(query, timezone)
  const dateFormat = groupByDateFormat(query.granularity)
  const titleRows = await BookTitle.aggregate([
    {
      $lookup: {
        from: Circulation.collection.name,
        let: { titleId: '$_id' },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ['$bookTitleId', '$$titleId'] }, { $gte: ['$issueDate', start] }, { $lte: ['$issueDate', end] }] } } },
          { $group: { _id: null, borrowCount: { $sum: 1 }, borrowers: { $addToSet: '$studentId' } } },
        ],
        as: 'periodCirculation',
      },
    },
    {
      $lookup: {
        from: 'bookcopies',
        let: { titleId: '$_id' },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ['$bookTitleId', '$$titleId'] }, { $eq: ['$isActive', true] }] } } },
          { $group: {
            _id: null,
            totalCopies: { $sum: 1 },
            availableCopies: { $sum: { $cond: [{ $eq: ['$status', 'AVAILABLE'] }, 1, 0] } },
            issuedCopies: { $sum: { $cond: [{ $eq: ['$status', 'ISSUED'] }, 1, 0] } },
            reservedCopies: { $sum: { $cond: [{ $eq: ['$status', 'RESERVED'] }, 1, 0] } },
          } },
        ],
        as: 'copyCounts',
      },
    },
    {
      $lookup: {
        from: Reservation.collection.name,
        let: { titleId: '$_id' },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ['$bookTitleId', '$$titleId'] }, { $gte: ['$requestDate', start] }, { $lte: ['$requestDate', end] }] } } },
          { $group: {
            _id: null,
            pending: { $sum: { $cond: [{ $eq: ['$status', 'PENDING'] }, 1, 0] } },
            ready: { $sum: { $cond: [{ $eq: ['$status', 'READY_FOR_PICKUP'] }, 1, 0] } },
            fulfilled: { $sum: { $cond: [{ $in: ['$status', ['FULFILLED', 'COMPLETED']] }, 1, 0] } },
            expired: { $sum: { $cond: [{ $eq: ['$status', 'EXPIRED'] }, 1, 0] } },
            cancelled: { $sum: { $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0] } },
          } },
        ],
        as: 'periodReservations',
      },
    },
    {
      $lookup: {
        from: Reservation.collection.name,
        let: { titleId: '$_id' },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ['$bookTitleId', '$$titleId'] }, { $in: ['$status', ACTIVE_RESERVATION_STATUSES] }] } } },
          { $group: {
            _id: null,
            pending: { $sum: { $cond: [{ $eq: ['$status', 'PENDING'] }, 1, 0] } },
            ready: { $sum: { $cond: [{ $eq: ['$status', 'READY_FOR_PICKUP'] }, 1, 0] } },
          } },
        ],
        as: 'activeReservationCounts',
      },
    },
    {
      $project: {
        title: 1, authors: 1, category: 1, department: 1, isActive: 1,
        borrowCount: { $ifNull: [{ $arrayElemAt: ['$periodCirculation.borrowCount', 0] }, 0] },
        uniqueBorrowers: { $size: { $ifNull: [{ $arrayElemAt: ['$periodCirculation.borrowers', 0] }, []] } },
        copies: { $ifNull: [{ $arrayElemAt: ['$copyCounts', 0] }, { totalCopies: 0, availableCopies: 0, issuedCopies: 0, reservedCopies: 0 }] },
        reservations: { $ifNull: [{ $arrayElemAt: ['$periodReservations', 0] }, { pending: 0, ready: 0, fulfilled: 0, expired: 0, cancelled: 0 }] },
        activeReservations: { $ifNull: [{ $arrayElemAt: ['$activeReservationCounts', 0] }, { pending: 0, ready: 0 }] },
      },
    },
  ])

  const titles = titleRows.map((row) => {
    const stock = {
      totalCopies: row.copies.totalCopies || 0,
      availableCopies: row.copies.availableCopies || 0,
      issuedCopies: row.copies.issuedCopies || 0,
      reservedCopies: row.copies.reservedCopies || 0,
    }
    const pendingReservations = row.activeReservations.pending || 0
    const reservationCount = Object.values(row.reservations).reduce((sum, count) => sum + count, 0)
    return {
      id: String(row._id),
      title: row.title,
      isActive: row.isActive !== false,
      authors: row.authors || [],
      category: row.category || 'Uncategorized',
      department: row.department || 'Unassigned',
      borrowCount: row.borrowCount || 0,
      uniqueBorrowers: row.uniqueBorrowers || 0,
      ...stock,
      activeReservations: pendingReservations + (row.activeReservations.ready || 0),
      reservationCount,
      pendingReservations,
      reservationCounts: row.reservations,
      ...classifyDemand({ borrowCount: row.borrowCount || 0, ...stock, pendingReservations }),
    }
  })

  const [reservationStatuses, overdueCount, activeReservationsCount, studentCount, baselineBorrowDemand, departmentBorrowing, departmentTitles, departmentCategories, trendIssues, trendReturns, trendReservations, copyDays, mostActiveBorrowers, overdueMembers] = await Promise.all([
    Reservation.aggregate([
      { $match: { requestDate: { $gte: start, $lte: end } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    Circulation.countDocuments({ status: { $in: ['ISSUED', 'OVERDUE'] }, dueDate: { $lt: new Date() } }),
    Reservation.countDocuments({ status: { $in: ACTIVE_RESERVATION_STATUSES } }),
    Student.countDocuments({ isActive: true }),
    Circulation.countDocuments({
      issueDate: { $lt: start },
      $or: [{ returnDate: null }, { returnDate: { $gt: start } }],
    }),
    Circulation.aggregate([
      { $match: { issueDate: { $gte: start, $lte: end } } },
      { $lookup: { from: Student.collection.name, localField: 'studentId', foreignField: '_id', as: 'member' } },
      { $unwind: '$member' },
      { $group: { _id: { $ifNull: ['$member.department', 'Unassigned'] }, borrowCount: { $sum: 1 }, borrowers: { $addToSet: '$studentId' } } },
      { $project: { department: '$_id', borrowCount: 1, uniqueBorrowers: { $size: '$borrowers' } } },
      { $sort: { borrowCount: -1 } },
    ]),
    Circulation.aggregate([
      { $match: { issueDate: { $gte: start, $lte: end } } },
      { $lookup: { from: Student.collection.name, localField: 'studentId', foreignField: '_id', as: 'member' } },
      { $unwind: '$member' },
      { $lookup: { from: BookTitle.collection.name, localField: 'bookTitleId', foreignField: '_id', as: 'book' } },
      { $unwind: '$book' },
      { $group: { _id: { department: { $ifNull: ['$member.department', 'Unassigned'] }, title: '$book.title', category: '$book.category' }, borrowCount: { $sum: 1 } } },
      { $sort: { borrowCount: -1 } },
    ]),
    Circulation.aggregate([
      { $match: { issueDate: { $gte: start, $lte: end } } },
      { $lookup: { from: Student.collection.name, localField: 'studentId', foreignField: '_id', as: 'member' } },
      { $unwind: '$member' },
      { $lookup: { from: BookTitle.collection.name, localField: 'bookTitleId', foreignField: '_id', as: 'book' } },
      { $unwind: '$book' },
      { $group: { _id: { department: { $ifNull: ['$member.department', 'Unassigned'] }, category: { $ifNull: ['$book.category', 'Uncategorized'] } }, borrowCount: { $sum: 1 } } },
      { $sort: { borrowCount: -1 } },
    ]),
    Circulation.aggregate([
      { $match: { issueDate: { $gte: start, $lte: end } } },
      { $group: { _id: { $dateToString: { format: dateFormat, date: '$issueDate', timezone } }, count: { $sum: 1 } } },
    ]),
    Circulation.aggregate([
      { $match: { returnDate: { $gte: start, $lte: end } } },
      { $group: { _id: { $dateToString: { format: dateFormat, date: '$returnDate', timezone } }, count: { $sum: 1 } } },
    ]),
    Reservation.aggregate([
      { $match: { requestDate: { $gte: start, $lte: end } } },
      { $group: { _id: { $dateToString: { format: dateFormat, date: '$requestDate', timezone } }, count: { $sum: 1 } } },
    ]),
    Circulation.aggregate([
      { $match: { issueDate: { $lt: end }, $or: [{ returnDate: null }, { returnDate: { $gt: start } }] } },
      { $lookup: { from: 'bookcopies', localField: 'bookCopyId', foreignField: '_id', as: 'copy' } },
      { $unwind: '$copy' },
      { $match: { 'copy.isActive': true } },
      { $project: {
        clippedStart: { $max: ['$issueDate', start] },
        clippedEnd: { $min: [{ $ifNull: ['$returnDate', end] }, end] },
      } },
      { $project: { copyDays: { $max: [0, { $divide: [{ $subtract: ['$clippedEnd', '$clippedStart'] }, DAY_MS] }] } } },
      { $group: { _id: null, copyDays: { $sum: '$copyDays' } } },
    ]),
    Circulation.aggregate([
      { $match: { issueDate: { $gte: start, $lte: end } } },
      { $group: { _id: '$studentId', borrowCount: { $sum: 1 } } },
      { $sort: { borrowCount: -1 } },
      { $limit: 10 },
      { $lookup: { from: Student.collection.name, localField: '_id', foreignField: '_id', as: 'student' } },
      { $unwind: '$student' },
      { $project: { name: '$student.name', registerNumber: '$student.registerNumber', department: '$student.department', borrowCount: 1 } },
    ]),
    Circulation.distinct('studentId', {
      status: { $in: ['ISSUED', 'OVERDUE'] },
      dueDate: { $lt: new Date() },
    }),
  ])

  const countBy = (rows) => Object.fromEntries(rows.map(({ _id, count }) => [_id, count]))
  const categoryMap = new Map()
  for (const title of titles) {
    const category = categoryMap.get(title.category) || { category: title.category, borrowCount: 0, titleCount: 0, availableCopies: 0 }
    category.borrowCount += title.borrowCount
    category.titleCount += 1
    category.availableCopies += title.availableCopies
    categoryMap.set(title.category, category)
  }
  const totalBorrowCount = titles.reduce((sum, title) => sum + title.borrowCount, 0)
  const categories = [...categoryMap.values()]
    .map((item) => ({ ...item, percentage: totalBorrowCount ? Number((item.borrowCount / totalBorrowCount * 100).toFixed(1)) : 0 }))
    .sort((a, b) => b.borrowCount - a.borrowCount)
  const categoryByDepartment = new Map()
  const groupedTitlesByDepartment = new Map()
  for (const item of departmentTitles) {
    if (!groupedTitlesByDepartment.has(item._id.department)) groupedTitlesByDepartment.set(item._id.department, [])
    const rows = groupedTitlesByDepartment.get(item._id.department)
    if (rows.length < 3) rows.push({ title: item._id.title, borrowCount: item.borrowCount })
  }
  const groupedCategoriesByDepartment = new Map()
  for (const item of departmentCategories) {
    if (!groupedCategoriesByDepartment.has(item._id.department)) groupedCategoriesByDepartment.set(item._id.department, [])
    const rows = groupedCategoriesByDepartment.get(item._id.department)
    if (rows.length < 3) rows.push({ category: item._id.category, borrowCount: item.borrowCount })
  }
  for (const item of departmentBorrowing) {
    categoryByDepartment.set(item.department, {
      ...item,
      mostBorrowedCategories: groupedCategoriesByDepartment.get(item.department) || [],
      mostBorrowedTitles: groupedTitlesByDepartment.get(item.department) || [],
    })
  }

  const trendMap = new Map()
  for (const [key, rows] of [['issues', trendIssues], ['returns', trendReturns], ['reservations', trendReservations]]) {
    for (const { _id, count } of rows) {
      const current = trendMap.get(_id) || { date: _id, issues: 0, returns: 0, reservations: 0 }
      current[key] = count
      trendMap.set(_id, current)
    }
  }
  const trends = [...trendMap.values()].sort((a, b) => a.date.localeCompare(b.date))
  let netDemand = baselineBorrowDemand
  for (const item of trends) {
    netDemand += item.issues - item.returns
    item.activeBorrowDemand = Math.max(0, netDemand)
  }

  const statusCounts = countBy(reservationStatuses)
  const activeQueueSizes = await Reservation.aggregate([
    { $match: { status: { $in: ACTIVE_RESERVATION_STATUSES } } },
    { $group: { _id: '$bookTitleId', queueLength: { $sum: 1 } } },
    { $group: { _id: null, averageQueueLength: { $avg: '$queueLength' } } },
  ])
  const activeTitles = titles.filter((title) => title.isActive)
  const totalTitles = activeTitles.length
  const totalCopies = titles.reduce((sum, title) => sum + title.totalCopies, 0)
  const requestedLimit = query.limit === 'all' ? titles.length : Math.min(500, Number(query.limit) || 10)
  const recommendationRows = activeTitles.filter((title) => title.recommendation)
  const borrowers = await Circulation.distinct('studentId', { issueDate: { $gte: start, $lte: end } })
  const utilizationAvailableCopyDays = totalCopies * days
  const issuedCopyDays = copyDays[0]?.copyDays
  const mostReserved = titles
    .filter((title) => title.reservationCount > 0)
    .sort((a, b) => b.reservationCount - a.reservationCount || b.activeReservations - a.activeReservations)
  const longestQueues = activeTitles
    .filter((title) => title.activeReservations > 0)
    .sort((a, b) => b.activeReservations - a.activeReservations || b.pendingReservations - a.pendingReservations)

  return {
    range: { from: start.toISOString(), to: end.toISOString(), days },
    summary: {
      totalTitles,
      totalCopies,
      totalBorrowTransactions: totalBorrowCount,
      currentlyIssuedCopies: titles.reduce((sum, title) => sum + title.issuedCopies, 0),
      availableCopies: titles.reduce((sum, title) => sum + title.availableCopies, 0),
      activeReservations: activeReservationsCount,
      overdueBooks: overdueCount,
      highDemandTitles: activeTitles.filter((title) => ['HIGH DEMAND', 'CRITICAL STOCK PRESSURE'].includes(title.classification)).length,
      categoriesWithDemand: categories.filter((category) => category.borrowCount > 0).length,
      titlesRequiringStock: recommendationRows.length,
      uniqueBorrowers: borrowers.length,
      activeBorrowers: borrowers.length,
      membersWithOverdueBooks: overdueMembers.length,
      averageBooksBorrowedPerMember: studentCount ? Number((totalBorrowCount / studentCount).toFixed(2)) : 0,
      copyUtilizationPercentage: utilizationAvailableCopyDays
        ? Number(((issuedCopyDays || 0) / utilizationAvailableCopyDays * 100).toFixed(1))
        : null,
      copyUtilizationAvailable: utilizationAvailableCopyDays > 0,
      highestDemandCategory: categories[0]?.category || null,
    },
    mostBorrowed: titles.filter((title) => title.borrowCount > 0).sort((a, b) => b.borrowCount - a.borrowCount).slice(0, requestedLimit),
    catalogSnapshot: activeTitles
      .slice()
      .sort((a, b) => a.title.localeCompare(b.title))
      .slice(0, requestedLimit)
      .map(({ id, title, authors, category, department, totalCopies, availableCopies, issuedCopies, reservedCopies }) => ({
        id, title, authors, category, department, totalCopies, availableCopies, issuedCopies, reservedCopies,
      })),
    catalogSnapshotTotal: activeTitles.length,
    categories,
    trends,
    highDemand: activeTitles.filter((title) => title.classification === 'CRITICAL STOCK PRESSURE' || title.classification === 'HIGH DEMAND'),
    mostReserved,
    longestQueues,
    reservationStats: {
      pending: statusCounts.PENDING || 0,
      readyForPickup: statusCounts.READY_FOR_PICKUP || 0,
      expired: statusCounts.EXPIRED || 0,
      fulfilled: (statusCounts.FULFILLED || 0) + (statusCounts.COMPLETED || 0),
      cancelled: statusCounts.CANCELLED || 0,
      averageWaitingQueueLength: Number((activeQueueSizes[0]?.averageQueueLength || 0).toFixed(1)),
    },
    departments: [...categoryByDepartment.values()],
    mostActiveBorrowers,
    recommendations: recommendationRows.map((title) => ({
      ...title,
      reason: `${title.borrowCount} completed borrowing transaction(s), ${title.pendingReservations} pending reservation(s), ${title.availableCopies} available of ${title.totalCopies} registered copies.`,
      suggestedAction: 'Consider additional copies; review this data with the acquisition team before purchasing.',
    })),
    thresholds: {
      highDemand: 'At least 5 completed issues and at least 2 issues per registered copy in the selected period.',
      criticalStockPressure: 'No available copies with a pending reservation or at least 5 issues; alternatively, 100%+ pending-reservation pressure and at least 5 issues.',
    },
  }
}
