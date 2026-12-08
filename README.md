# Assisted eKYC pivot report

Responsive page for generating an employee-by-application-status pivot from the
latest assisted eKYC report. The raw report is streamed and processed in server
memory; it is never saved to disk. The bearer token and signed file URL stay on
the Express server.

## Run locally

1. Use Node.js 18 or newer.
2. Install dependencies with `npm install`.
3. Copy `.env.example` to `.env` and set `DEXTER_BEARER_TOKEN` to a newly
   issued token. Do not reuse a token pasted into chat or commit `.env`.
4. Start the page with `npm start`, then open `http://localhost:3000`.

The status request uses the current date in the `Asia/Dhaka` time zone. Select
**Generate pivot report** to generate or retrieve the source CSV and summarize
the `Employee name` and `Latest Application Status` columns. The page displays
the pivot and offers a formatted Excel workbook with status counts and grand
totals, plus a copy-as-image action for pasting the formatted summary. The
copied image uses a compact Excel-style pivot layout. The source CSV is
processed as a stream and is not retained; only the
latest aggregated pivot is retained in memory so the Excel download uses the
result just generated. Each new **Generate pivot report** request fetches and
processes the source report again. When a report is already available, the page
loads and displays its pivot automatically on visit and shows its generation
time in the Asia/Dhaka time zone.
"# ekyc-report-automation" 
