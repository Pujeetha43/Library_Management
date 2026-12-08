import { useEffect, useState } from 'react'

const dateValue = (date) => {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 10)
}

function rangeStart(days) {
  const from = new Date()
  from.setDate(from.getDate() - days + 1)
  return dateValue(from)
}

function BarChart({ title, rows, labelKey, valueKey, secondaryKey }) {
  const max = Math.max(1, ...rows.map((row) => row[valueKey] || 0), ...(secondaryKey ? rows.map((row) => row[secondaryKey] || 0) : []))
  return (
    <section className="panel demand-chart">
      <div className="panel-heading"><h3>{title}</h3></div>
      {rows.length ? <div className="demand-bars">
        {rows.map((row, index) => <div className="demand-bar-row" key={`${row[labelKey]}-${index}`} title={`${row[labelKey]}: ${row[valueKey] || 0}${secondaryKey ? ` · reservations ${row[secondaryKey] || 0}` : ''}`}>
          <span className="demand-bar-label">{row[labelKey]}</span>
          <div className="demand-bar-track">
            <span className="demand-bar-primary" style={{ width: `${Math.max(1, ((row[valueKey] || 0) / max) * 100)}%` }} />
            {secondaryKey && <span className="demand-bar-secondary" style={{ width: `${Math.max(0, ((row[secondaryKey] || 0) / max) * 100)}%` }} />}
          </div>
          <strong>{row[valueKey] || 0}{secondaryKey ? ` / ${row[secondaryKey] || 0}` : ''}</strong>
        </div>)}
      </div> : <div className="empty-state">No borrowing activity available for the selected period.</div>}
      {secondaryKey && <small className="demand-legend"><span>Borrowings</span><span>Reservations</span></small>}
    </section>
  )
}

function CategoryChart({ rows }) {
  const colors = ['#0f766e', '#145084', '#5b7c99', '#67a68f', '#ddaa53', '#7584ab', '#bc7966']
  const segments = rows.reduce((parts, row, index) => {
    const start = parts.length ? parts[parts.length - 1].end : 0
    const end = start + row.percentage
    return [...parts, { color: colors[index % colors.length], start, end }]
  }, []).map((part) => `${part.color} ${part.start}% ${part.end}%`)
  return <section className="panel demand-chart">
    <div className="panel-heading"><h3>Category borrowing distribution</h3></div>
    {rows.some((row) => row.borrowCount) ? <>
      <div className="demand-donut-wrap"><div className="demand-donut" role="img" aria-label="Doughnut chart of borrowing share by category" style={{ background: `conic-gradient(${segments.join(', ')})` }}><span>{rows.reduce((sum, row) => sum + row.borrowCount, 0)}<small>issues</small></span></div></div>
      <div className="demand-category-legend">{rows.filter((row) => row.borrowCount).map((row, index) => <div key={row.category}><i style={{ backgroundColor: colors[index % colors.length] }} /><span>{row.category}</span><strong>{row.percentage}%</strong></div>)}</div>
    </> : <div className="empty-state">No category borrowing activity available for the selected period.</div>}
  </section>
}

function TrendChart({ rows }) {
  const width = 720
  const height = 220
  const padding = 22
  const max = Math.max(1, ...rows.flatMap((row) => [row.issues, row.returns, row.reservations]))
  const points = (key) => rows.map((row, index) => {
    const x = rows.length < 2 ? width / 2 : padding + index * (width - padding * 2) / (rows.length - 1)
    const y = height - padding - (row[key] || 0) / max * (height - padding * 2)
    return `${x},${y}`
  }).join(' ')
  return <section className="panel demand-chart">
    <div className="panel-heading"><h3>Borrowing, returns and new reservations</h3></div>
    {rows.length ? <div className="demand-line-wrap">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Line chart of borrowing, returns and reservation activity">
        {[0, 1, 2, 3].map((line) => <line key={line} x1={padding} x2={width - padding} y1={padding + line * (height - padding * 2) / 3} y2={padding + line * (height - padding * 2) / 3} className="demand-grid-line" />)}
        <polyline points={points('issues')} className="demand-line issues" />
        <polyline points={points('returns')} className="demand-line returns" />
        <polyline points={points('reservations')} className="demand-line reservations" />
      </svg>
      <div className="demand-legend"><span>Borrowings</span><span>Returns</span><span>Reservations</span></div>
      <small className="demand-date-labels"><span>{rows[0].date}</span><span>{rows[rows.length - 1].date}</span></small>
    </div> : <div className="empty-state">No activity available for the selected period.</div>}
  </section>
}

export function DemandAnalysis({ loadAnalysis }) {
  const [range, setRange] = useState('30')
  const [from, setFrom] = useState(() => rangeStart(30))
  const [to, setTo] = useState(() => dateValue(new Date()))
  const [granularity, setGranularity] = useState('daily')
  const [bookLimit, setBookLimit] = useState('10')
  const [response, setResponse] = useState(null)
  const queryKey = `${from}:${to}:${granularity}:${bookLimit}`

  useEffect(() => {
    let active = true
    loadAnalysis({ from, to, granularity, limit: bookLimit })
      .then((result) => { if (active) setResponse({ key: queryKey, data: result }) })
      .catch((failure) => { if (active) setResponse({ key: queryKey, error: failure instanceof Error ? failure.message : 'Demand analysis could not be loaded.' }) })
    return () => { active = false }
  }, [from, to, granularity, bookLimit, loadAnalysis, queryKey])

  const loading = response?.key !== queryKey
  const error = loading ? '' : response?.error || ''
  const data = loading || error ? null : response?.data
  const summary = data?.summary || {}
  const hasActivity = Boolean(
    summary.totalBorrowTransactions
    || summary.activeReservations
    || data?.trends?.length,
  )
  const topCategories = data?.categories || []
  const topBooks = data?.mostBorrowed || []
  const topReservations = data?.mostReserved || []
  const longestQueues = data?.longestQueues || []
  const departments = data?.departments || []
  const recommendations = data?.recommendations || []
  const kpis = [
    ['Book titles', summary.totalTitles],
    ['Physical copies', summary.totalCopies],
    ['Borrow transactions', summary.totalBorrowTransactions],
    ['Currently issued', summary.currentlyIssuedCopies],
    ['Available copies', summary.availableCopies],
    ['Active reservations', summary.activeReservations],
    ['Overdue books', summary.overdueBooks],
    ['High-demand titles', summary.highDemandTitles],
    ['Categories with demand', summary.categoriesWithDemand],
    ['Titles to review for stock', summary.titlesRequiringStock],
  ]

  const updateRange = (value) => {
    setRange(value)
    if (value !== 'custom') {
      setFrom(rangeStart(Number(value)))
      setTo(dateValue(new Date()))
    }
  }

  return <div className="demand-analysis">
    <section className="panel demand-heading">
      <div className="panel-heading">
        <div><h2>Demand Analysis</h2><small>Completed issue records, physical-copy stock and reservation activity. Renewals are not counted as new borrowing events.</small></div>
        <div className="demand-filters">
          <label>Period<select value={range} onChange={(event) => updateRange(event.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 3 months</option><option value="180">Last 6 months</option><option value="365">Last 12 months</option><option value="custom">Custom</option></select></label>
          <label>From<input type="date" value={from} max={to} onChange={(event) => { setRange('custom'); setFrom(event.target.value) }} /></label>
          <label>To<input type="date" value={to} min={from} max={dateValue(new Date())} onChange={(event) => { setRange('custom'); setTo(event.target.value) }} /></label>
          <label>Trend grouping<select value={granularity} onChange={(event) => setGranularity(event.target.value)}><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
          <label>Book ranking<select value={bookLimit} onChange={(event) => setBookLimit(event.target.value)}><option value="5">Top 5</option><option value="10">Top 10</option><option value="all">All titles</option></select></label>
        </div>
      </div>
      {loading && <div className="demand-loading" role="status">Loading live library activity…</div>}
      {error && <div className="validation-box validation-error" role="alert">{error}</div>}
    </section>

    {!loading && !error && <>
      <section className="kpi-grid demand-kpis">{kpis.map(([label, value]) => <article className="stat-card" key={label}><span>{label}</span><strong>{value ?? '—'}</strong></article>)}</section>

      {!hasActivity && <>
        <section className="demand-empty-banner" role="status">
          <span className="demand-empty-icon" aria-hidden="true">i</span>
          <div>
            <strong>No demand activity in this date range</strong>
            <p>The catalog is connected: {summary.totalTitles || 0} titles and {summary.totalCopies || 0} copies are registered, with {summary.availableCopies || 0} currently available. Demand charts will populate when circulation or reservation activity is recorded. Try a wider date range if you expect older activity.</p>
          </div>
        </section>

        <section className="panel demand-inventory-panel">
          <div className="panel-heading">
            <div><h3>Catalog inventory baseline</h3><small>Current stock for up to {bookLimit === 'all' ? data?.catalogSnapshotTotal || 0 : bookLimit} titles; borrowing counts are zero for this selected period.</small></div>
          </div>
          <div className="table-wrap">
            <table><thead><tr><th>Title</th><th>Category</th><th>Department</th><th>Total copies</th><th>Available</th><th>Issued</th><th>Reserved</th></tr></thead>
              <tbody>{(data?.catalogSnapshot || []).map((book) => <tr key={book.id}>
                <td>{book.title}<small className="table-subtitle">{book.authors.join(', ') || 'Author not recorded'}</small></td>
                <td>{book.category}</td><td>{book.department}</td><td>{book.totalCopies}</td>
                <td><span className="demand-stock-value">{book.availableCopies}</span></td><td>{book.issuedCopies}</td><td>{book.reservedCopies}</td>
              </tr>)}</tbody>
            </table>
            {!(data?.catalogSnapshot || []).length && <div className="empty-state">No active catalog titles are available for this inventory view.</div>}
          </div>
        </section>
      </>}

      {hasActivity && <>
      <div className="demand-chart-grid">
        <BarChart title="Most borrowed books" rows={topBooks.slice(0, 10)} labelKey="title" valueKey="borrowCount" />
        <CategoryChart rows={topCategories} />
        <TrendChart rows={data?.trends || []} />
        <BarChart title="Most reserved titles" rows={topReservations.slice(0, 10)} labelKey="title" valueKey="reservationCount" />
        <BarChart title="Borrowings vs reservations in selected period" rows={topBooks.slice(0, 8)} labelKey="title" valueKey="borrowCount" secondaryKey="reservationCount" />
        <BarChart title="Department borrowing activity" rows={departments.slice(0, 10)} labelKey="department" valueKey="borrowCount" />
      </div>

      <section className="panel">
        <div className="panel-heading"><div><h3>Most borrowed books</h3><small>Ranked by completed issue transactions in the selected period.</small></div></div>
        <div className="table-wrap"><table><thead><tr><th>Rank</th><th>Book title / author</th><th>Category</th><th>Total copies</th><th>Times issued</th><th>Unique borrowers</th><th>Available</th><th>Active reservations</th><th>Classification</th></tr></thead><tbody>
          {topBooks.map((book, index) => <tr key={book.id}><td>{index + 1}</td><td>{book.title}<small className="table-subtitle">{book.authors.join(', ') || 'Author not recorded'}</small></td><td>{book.category}</td><td>{book.totalCopies}</td><td>{book.borrowCount}</td><td>{book.uniqueBorrowers}</td><td>{book.availableCopies}</td><td>{book.activeReservations}</td><td>{book.classification}</td></tr>)}
        </tbody></table>{!topBooks.length && <div className="empty-state">No borrowing activity available for the selected period.</div>}</div>
      </section>

      <section className="panel">
        <div className="panel-heading"><div><h3>High-demand / low-stock titles</h3><small>Borrowing popularity and stock pressure are separate signals.</small></div></div>
        <div className="table-wrap"><table><thead><tr><th>Title</th><th>Copies</th><th>Available</th><th>Issued</th><th>Pending reservations</th><th>Reservation pressure</th><th>Borrowings</th><th>Demand / copy</th><th>Classification</th></tr></thead><tbody>
          {(data?.highDemand || []).map((book) => <tr key={book.id}><td>{book.title}<small className="table-subtitle">{book.authors.join(', ') || 'Author not recorded'} · {book.category}</small></td><td>{book.totalCopies}</td><td>{book.availableCopies}</td><td>{book.issuedCopies}</td><td>{book.pendingReservations}</td><td>{book.reservationPressure === null ? 'Unavailable' : `${book.reservationPressure}%`}</td><td>{book.borrowCount}</td><td>{book.demandPerCopy ?? 'Unavailable'}</td><td>{book.classification}</td></tr>)}
        </tbody></table>{!data?.highDemand?.length && <div className="empty-state">No titles currently meet the high-demand or stock-pressure criteria.</div>}</div>
      </section>

      <section className="dashboard-grid demand-two-column-grid">
        <section className="panel">
          <div className="panel-heading"><div><h3>Reservation demand</h3><small>Historical counts use the selected period; queue length uses currently active reservations.</small></div></div>
          <div className="kpi-grid small-grid demand-reservation-kpis">{[['Pending', data?.reservationStats.pending], ['Ready for pickup', data?.reservationStats.readyForPickup], ['Expired', data?.reservationStats.expired], ['Fulfilled', data?.reservationStats.fulfilled], ['Cancelled', data?.reservationStats.cancelled], ['Average active queue', data?.reservationStats.averageWaitingQueueLength]].map(([label, value]) => <article className="stat-card" key={label}><span>{label}</span><strong>{value ?? 0}</strong></article>)}</div>
          <div className="table-wrap"><table><thead><tr><th>Longest active queues</th><th>Queue length</th><th>Pending</th><th>Ready for pickup</th></tr></thead><tbody>{longestQueues.slice(0, 10).map((book) => <tr key={book.id}><td>{book.title}</td><td>{book.activeReservations}</td><td>{book.pendingReservations}</td><td>{book.activeReservations - book.pendingReservations}</td></tr>)}</tbody></table>{!longestQueues.length && <div className="empty-state">No active waiting queues.</div>}</div>
        </section>
        <section className="panel demand-utilization-panel">
          <div className="panel-heading"><div><h3>Copy utilization</h3><small>Issued copy-days divided by registered copy-days in the selected observation period.</small></div></div>
          <div className="demand-utilization">{summary.copyUtilizationAvailable ? `${summary.copyUtilizationPercentage}%` : 'Unavailable'}<small>{summary.copyUtilizationAvailable ? 'Calculated from issue and return intervals.' : 'No registered copy-days are available for this period.'}</small></div>
        </section>
      </section>

      <section className="dashboard-grid demand-two-column-grid">
        <section className="panel">
          <div className="panel-heading"><div><h3>Most active borrowers</h3><small>Member identifiers are visible to authorized staff only.</small></div></div>
          <div className="compact-record-list">{(data?.mostActiveBorrowers || []).map((member) => <div key={member._id}><span><strong>{member.name}</strong><small>{member.registerNumber} · {member.department || 'Department not recorded'}</small></span><strong>{member.borrowCount} issues</strong></div>)}
            {!data?.mostActiveBorrowers?.length && <div className="empty-state">No borrowing activity available for the selected period.</div>}</div>
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h3>Department demand</h3><small>{summary.membersWithOverdueBooks || 0} members currently have overdue loans.</small></div></div>
          <div className="compact-record-list">{departments.map((item) => <div key={item.department}><span><strong>{item.department}</strong><small>{item.uniqueBorrowers} distinct borrowers · Categories: {item.mostBorrowedCategories.map((entry) => entry.category).join(', ') || '—'} · Titles: {item.mostBorrowedTitles.map((entry) => entry.title).join(', ') || '—'}</small></span><strong>{item.borrowCount} issues</strong></div>)}
            {!departments.length && <div className="empty-state">No department borrowing activity available for the selected period.</div>}</div>
        </section>
      </section>

      <section className="panel">
        <div className="panel-heading"><div><h3>Recommended Acquisitions</h3><small>Transparent signals only; recommendations do not create purchase orders. Review with the librarian before procurement.</small></div></div>
        <div className="table-wrap"><table><thead><tr><th>Title</th><th>Copies</th><th>Available</th><th>Period issues</th><th>Active pending reservations</th><th>Reason</th><th>Suggested action</th></tr></thead><tbody>
          {recommendations.map((item) => <tr key={item.id}><td>{item.title}</td><td>{item.totalCopies}</td><td>{item.availableCopies}</td><td>{item.borrowCount}</td><td>{item.pendingReservations}</td><td>{item.reason}</td><td>{item.suggestedAction}</td></tr>)}
        </tbody></table>{!recommendations.length && <div className="empty-state">{summary.totalBorrowTransactions ? 'No acquisition recommendations meet the documented thresholds.' : 'Insufficient data for recommendation.'}</div>}</div>
      </section>

      <div className="demand-method-note"><strong>Classification rule:</strong> High demand requires at least 5 issues and at least 2 issues per registered copy in the selected period. Critical stock pressure requires zero available copies with a pending reservation or 5+ issues, or 100%+ pending-reservation pressure with 5+ issues. These are local review thresholds, not industry standards.</div>
      </>}
    </>}
  </div>
}
