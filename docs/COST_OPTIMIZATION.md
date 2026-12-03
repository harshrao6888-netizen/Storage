# Cost Optimization

Nothing paid has been provisioned. These are the design choices and the estimates to review before you approve anything.

## Design choices that keep costs low

- **Direct browser↔S3 transfer:** EC2 bandwidth is not spent on media. Uploads are free inbound; downloads pay S3 data-transfer-out only.
- **Thumbnails in galleries:** each grid tile fetches a WebP thumbnail of about 30–80 KB instead of a multi-MB original.
- **Lazy loading and pagination:** `limit ≤ 100` per request and infinite scroll. There is no "list everything" endpoint.
- **No routine S3 LIST calls:** metadata lives in DynamoDB. `HeadObject` runs once per completed upload, not per view.
- **Rename and move are metadata-only.** Objects are never copied.
- **Multipart hygiene:** API abort, lazy sweeper, and a 7-day lifecycle abort rule (avoids paying for invisible orphaned parts).
- **DynamoDB on-demand** with sparse GSIs and INCLUDE projections. There are no scans.
- **S3 Standard only.** No automatic transition to Glacier or Deep Archive, because retrieval delays and fees would hurt a photo app. Intelligent-Tiering could be considered later.
- **Quota:** default 100 GB (`storageLimitBytes`), enforced server-side.

## Rough monthly estimate (us-east-1 list prices; verify in the AWS Pricing Calculator)

| Item | Assumption | ≈ USD / month |
|---|---|---|
| S3 Standard storage | 100 GB | ~2.30 |
| S3 requests | ~20k PUT/POST + ~200k GET | ~0.20 |
| S3 data transfer out | 20 GB viewed/downloaded (first 100 GB/month free across AWS) | 0 – 1.80 |
| DynamoDB on-demand | < 1M requests, < 1 GB | < 1 |
| Cognito | 1 MAU (Lite tier free allowance) | 0 |
| EC2 t4g.small + 20 GB gp3 + IPv4 | on-demand, 24×7 | ~15 – 18 |
| CloudWatch Logs | < 1 GB ingested | < 0.60 |

S3 versioning roughly doubles storage for any object that is overwritten or deleted until old versions are purged. Cross-region backup doubles storage and adds replication transfer.

## AWS Budgets (recommended)

Create a monthly cost budget with email alerts at 50%, 80% and 100% actual and 100% forecasted. Optionally add a separate S3-only budget.
