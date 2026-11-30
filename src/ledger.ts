/**
 * Coverage ledger. One row per service, template, region, and fixture.
 *
 * `expectedMonthlyCents` is the frozen native result. A row is only `pass` when
 * the public page renders that value and the recompute probe agrees.
 */
import { PRICED_CONFIGURATION_VERSION } from "./contract.ts";
export interface LedgerEntry {
  id: string;
  service: string;
  template: string;
  region: string;
  fixture: string;
  specPath: string;
  receiptPath: string;
  expectedMonthlyCents: number;
  /**
   * One-time upfront cost the page renders alongside the monthly total. Needed
   * because an upfront-only estimate (Snowball devices, for example) has a
   * monthly row total of 0.00 and the row would otherwise say nothing. A
   * fixture that bills both records its one-off charge here too.
   */
  expectedUpfrontCents?: number;
  /** Support cost the page recomputes at render, when a plan is attached. */
  expectedSupportMonthlyCents?: number;
  /** Total the banner should show: services + support. */
  expectedRenderedMonthlyCents?: number;
  path: "native" | "bridge" | "unsupported";
  /**
   * `probe` is a second public link recomputed by the share page;
   * `editor` is the published link recomputed by the calculator editor.
   */
  oracle: "probe" | "editor" | "none";
  notes?: string;
}

export const LEDGER: LedgerEntry[] = [
  {
    id: "p0-eks-ebs-conformance-use2",
    service: "EKS + EBS conformance batch",
    template: "awsEks + amazonElasticBlockStore",
    region: "us-east-2",
    fixture: "3 EKS fixtures and all 7 EBS volume types with snapshots",
    specPath: "analysis/fixtures/conformance-p0-1.yaml",
    receiptPath: "receipts/conformance-p0-1.json",
    expectedMonthlyCents: 3102426,
    path: "native",
    oracle: "editor",
    notes: "per-row editor recompute; 10 fixtures in one estimate",
  },
  {
    id: "p0-vpc-conformance-1-use2",
    service: "VPC conformance batch 1",
    template: "vpn, network analyzer, reachability, traffic mirroring, public IPv4, IPAM, data transfer",
    region: "us-east-2",
    fixture: "7 VPC sub-services with nonzero values",
    specPath: "analysis/fixtures/conformance-p0-2.yaml",
    receiptPath: "receipts/conformance-p0-2.json",
    expectedMonthlyCents: 41626,
    path: "native",
    oracle: "editor",
    notes: "per-row editor recompute",
  },
  {
    id: "p0-vpc-conformance-2-use2",
    service: "VPC conformance batch 2",
    template: "route server, NAT, transit gateway, PrivateLink, gateway LB, Cloud WAN",
    region: "us-east-2",
    fixture: "6 VPC sub-services with nonzero values",
    specPath: "analysis/fixtures/conformance-p0-3.yaml",
    receiptPath: "receipts/conformance-p0-3.json",
    expectedMonthlyCents: 206482,
    path: "native",
    oracle: "editor",
    notes: "per-row editor recompute",
  },
  {
    id: "s3-standard-100gb-use2",
    service: "amazonS3Standard (via amazonSimpleStorageServiceGroup)",
    template: "s3Standard",
    region: "us-east-2",
    fixture: "100 GB/month Standard storage",
    specPath: "examples/s3-standard.yaml",
    receiptPath: "receipts/p1-s3-standard.json",
    expectedMonthlyCents: 230,
    path: "native",
    oracle: "probe",
    notes: "P0 vertical slice; selector parent emits subServices[]",
  },
  {
    id: "lambda-free-tier-10m-use2",
    service: "aWSLambda",
    template: "lambdaWithFreeTier",
    region: "us-east-2",
    fixture: "10M requests, 200 ms, 512 MB, free tier",
    specPath: "examples/lambda.yaml",
    receiptPath: "receipts/p1-lambda.json",
    expectedMonthlyCents: 1180,
    path: "native",
    oracle: "probe",
    notes: "replace + pricingComboV2, frequency and duration inputs, free tier subtraction",
  },
  {
    id: "cloudwatch-usage-use2",
    service: "amazonCloudWatch",
    template: "CloudWatch",
    region: "us-east-2",
    fixture: "10 metrics, 1M API requests, 5 GB logs, 3 dashboards, 10 alarms",
    specPath: "examples/cloudwatch.yaml",
    receiptPath: "receipts/p1-cloudwatch.json",
    expectedMonthlyCents: 1652,
    path: "native",
    oracle: "editor",
    notes:
      "region-less pricing meters merged from the pricing file's Any bucket; re-minted on its own published link (the probe-era link's stored payload no longer builds)",
  },
  {
    id: "sns-standard-topics-use2",
    service: "amazonSimpleNotificationService (via standardTopics)",
    template: "sns_t1",
    region: "us-east-2",
    fixture: "1M requests, 1M HTTP notifications",
    specPath: "examples/sns.yaml",
    receiptPath: "receipts/p1-sns.json",
    expectedMonthlyCents: 54,
    path: "native",
    oracle: "probe",
    notes: "selector parent with a required sub-service template",
  },
  {
    id: "sqs-standard-requests-use2",
    service: "amazonSimpleQueueService",
    template: "simpleQueueService",
    region: "us-east-2",
    fixture: "1M standard requests, no data transfer",
    specPath: "examples/sqs.yaml",
    receiptPath: "receipts/p1-sqs.json",
    expectedMonthlyCents: 40,
    path: "native",
    oracle: "probe",
    notes:
      "hashed metered unit labels; untouched dataTransferV2 rows render DT Inbound/Outbound lines",
  },
  {
    id: "xray-requests-use2",
    service: "awsXRay",
    template: "template_0",
    region: "us-east-2",
    fixture: "10M requests per month, default sampling, no Insights",
    specPath: "examples/xray.yaml",
    receiptPath: "receipts/p3-xray.json",
    expectedMonthlyCents: 5000,
    path: "native",
    oracle: "editor",
    notes:
      "P3 fixture promoted to a render receipt; single flat per-request rate; re-minted on its own published link (the probe-era link's stored payload no longer builds)",
  },
  {
    id: "cloudformation-extensions-use2",
    service: "awsCloudFormation",
    template: "CloudFormation",
    region: "us-east-2",
    fixture: "100 extensions, 1000 operations per day, 30 seconds each",
    specPath: "examples/cloudformation.yaml",
    receiptPath: "receipts/p3-cloudformation.json",
    expectedMonthlyCents: 273660,
    path: "native",
    oracle: "probe",
    notes: "P3 fixture promoted to a render receipt; frequency and duration conversion",
  },
  {
    id: "eventbridge-custom-events-use2",
    service: "amazonEventBridge",
    template: "template_0",
    region: "us-east-2",
    fixture: "10M custom events per month, 1 KB payload, same-account events",
    specPath: "examples/eventbridge.yaml",
    receiptPath: "receipts/p3-eventbridge.json",
    expectedMonthlyCents: 1000,
    path: "native",
    oracle: "probe",
    notes: "P3 fixture promoted to a render receipt; payload size drives the metered unit",
  },
  {
    id: "athena-queries-use2",
    service: "amazonAthena",
    template: "Athena",
    region: "us-east-2",
    fixture: "100 queries per day, 1 GB scanned, 4 DPUs",
    specPath: "examples/athena.yaml",
    receiptPath: "receipts/p3-athena.json",
    expectedMonthlyCents: 1485,
    path: "native",
    oracle: "probe",
    notes: "P3 fixture promoted to a render receipt; per-query day-to-month conversion",
  },
  {
    id: "s3-outbound-transfer-1tb-use2",
    service: "awsS3DataTransfer",
    template: "awsS3DataTransfer",
    region: "us-east-2",
    fixture: "1 TB/month outbound to the internet",
    specPath: "examples/s3-data-transfer.yaml",
    receiptPath: "receipts/p3-s3-data-transfer.json",
    expectedMonthlyCents: 9216,
    path: "native",
    oracle: "editor",
    notes:
      "non-empty dataTransferV2; the read-only probe drops these rows, so the editor recompute is the oracle",
  },
  {
    id: "dax-nodes-use2",
    service: "amazonDynamoDbDaxClusters",
    template: "dynamoDBDaxNodes",
    region: "us-east-2",
    fixture: "3 r5.large DAX nodes, hourly pricing",
    specPath: "examples/dax.yaml",
    receiptPath: "receipts/p3-dax.json",
    expectedMonthlyCents: 55845,
    path: "native",
    oracle: "probe",
    notes: "first columnFormIPM row; PLC_2.0 metadata, aggregations, and index price path",
  },
  {
    id: "column-form-rows-use2",
    service: "CodeBuild x2 + ElastiCache + MSK",
    template: "awsCodeBuild x2 + amazonElastiCache + amazonManagedStreamingForApacheKafkaMsk",
    region: "us-east-2",
    fixture:
      "two CodeBuild services (10 and 5 builds), ElastiCache 2 x cache.m5.xlarge, MSK 3 x m5.large",
    specPath: "examples/column-form-rows.yaml",
    receiptPath: "receipts/p2-column-form-rows.json",
    expectedMonthlyCents: 95746,
    path: "native",
    oracle: "editor",
    notes:
      "one row per column form; the live 'second row' is a second service (receipts/column-form-rows-probe.json)",
  },
  {
    id: "dependent-selectors-use2",
    service: "ElastiCache + OpenSearch + Redshift reserved",
    template: "amazonElastiCache + amazonElasticsearchService + amazonRedshift",
    region: "us-east-2",
    fixture:
      "ElastiCache 2 x cache.m5.xlarge Reserved 1yr All Upfront, OpenSearch 2 x r5.2xlarge.search Reserved 1yr No Upfront, Redshift 2 x ra3.4xlarge Reserved 1yr No Upfront",
    specPath: "examples/dependent-selectors.yaml",
    receiptPath: "receipts/p1-dependent-selectors.json",
    expectedMonthlyCents: 408070,
    expectedUpfrontCents: 348200,
    path: "native",
    oracle: "editor",
    notes:
      "dependent Term/Purchase selectors resolved from the price records; 3,482.00 upfront (analysis/FINDINGS.md section 14)",
  },
  {
    id: "utilization-pcs-use2",
    service: "awsPcs",
    template: "AWS PCS",
    region: "us-east-2",
    fixture: "length of time cluster is running at 0%, 50%, and 100%",
    specPath: "examples/utilization-pcs.yaml",
    receiptPath: "receipts/p1-utilization-pcs.json",
    expectedMonthlyCents: 65448,
    path: "native",
    oracle: "editor",
    notes:
      "utilization subtype with percentagePerMonth hours conversion; 3 rows cover min, middle, and max",
  },
  {
    id: "utilization-mediaconnect-use2",
    service: "awsElementalMediaConnect",
    template: "elementalMediaConnect",
    region: "us-east-2",
    fixture: "10 NDI flows at 0, 365, and 730 hours per month",
    specPath: "examples/utilization-mediaconnect.yaml",
    receiptPath: "receipts/p1-utilization-mediaconnect.json",
    expectedMonthlyCents: 1642500,
    path: "native",
    oracle: "editor",
    notes:
      "utilization subtype with hoursPerMonth; the editor recompute is the oracle because the service also carries dataTransferV2 rows",
  },
  {
    id: "deadline-cloud-utilization-use2",
    service: "awsDeadlineCloud",
    template: "template",
    region: "us-east-2",
    fixture: "1 c5.large Linux worker at 0%, 50%, and 100% utilization",
    specPath: "examples/utilization-deadline-cloud.yaml",
    receiptPath: "receipts/p2-deadline-cloud-utilization.json",
    expectedMonthlyCents: 40908,
    path: "native",
    oracle: "editor",
    notes:
      "utilization subtype plus spaced PLC_2.0 price-set labels (c5 large Linux ...); the labels resolve through the dependent-selector work",
  },
  {
    id: "direct-connect-utilization-use2",
    service: "awsDirectConnect",
    template: "template",
    region: "us-east-1",
    fixture: "1 Dedicated 10G port at Equinix LD4 - LD6 used 0, 365, and 730 hours",
    specPath: "examples/utilization-direct-connect.yaml",
    receiptPath: "receipts/p2-direct-connect-utilization.json",
    expectedMonthlyCents: 246375,
    path: "native",
    oracle: "editor",
    notes:
      "a price map with no regionAttributes.Location is not region-scoped, and the index path takes the region name for Location and From Location (analysis/FINDINGS.md section 16)",
  },
  {
    id: "utilization-selector-emr-use2",
    service: "amazonEmrMasterNode + amazonEmrCoreNode + amazonEmrTaskNode",
    template: "template_0 (all three node children)",
    region: "us-east-2",
    fixture: "m5.xlarge at 50% (1 node), 100% (2 nodes), and 25% (3 nodes)",
    specPath: "examples/utilization-emr.yaml",
    receiptPath: "receipts/p1-utilization-emr.json",
    expectedMonthlyCents: 11388,
    path: "native",
    oracle: "editor",
    notes:
      "column-form utilization rows supply the hours the hourly model multiplies; each child prices at a different utilization (analysis/FINDINGS.md section 17)",
  },
  {
    id: "utilization-selector-workspaces-use2",
    service: "amazonWorkspaces (Monthly + Hourly) + workSpacesCore + workSpacesInstances",
    template: "workspaces + workspacesInstances",
    region: "us-east-2",
    fixture:
      "Personal Monthly (33.00) and Hourly 160h (55.25), Core Monthly (29.00), managed c5.12xlarge Monthly (2,180.33)",
    specPath: "examples/utilization-workSpaces.yaml",
    receiptPath: "receipts/p1-utilization-workSpaces.json",
    expectedMonthlyCents: 229758,
    path: "native",
    oracle: "editor",
    notes:
      "the Billing option utilization row is also a price selector; remap.keyValue turns the aggregation's AlwaysOn/AutoStop into the row's Monthly/Hourly (analysis/FINDINGS.md section 17)",
  },
  {
    id: "fsx-lustre-use2",
    service: "amazonFSxForLustre",
    template: "persistent",
    region: "us-east-2",
    fixture: "1200 GB SSD, 125 MBps/TiB, 50% compression savings, no backup",
    specPath: "examples/fsx-lustre.yaml",
    receiptPath: "receipts/p2-fsx-lustre.json",
    expectedMonthlyCents: 17432,
    path: "native",
    oracle: "editor",
    notes:
      "replace is a global substring substitution and a displayIf ordering comparison coerces an uncomputed component to 0, so the 1200 GB branch rounds up (174.32 = 1200 x 0.000199 x 730)",
  },
  {
    id: "keyspaces-percent-input-use2",
    service: "amazonKeyspaces",
    template: "keyspacesOnDemandCapacityNew",
    region: "us-east-2",
    fixture: "1M writes, 1M reads, 100 GB, LOCAL_ONE reads at the 100% default",
    specPath: "examples/keyspaces-column-form.yaml",
    receiptPath: "receipts/p1-keyspaces.json",
    expectedMonthlyCents: 2569,
    path: "native",
    oracle: "editor",
    notes:
      "percentInput saves the entered percent, so the rehydrated summary keeps LOCAL_ONE reads (1); this is the 25.69 vs 25.63 oracle from D-026",
  },
  {
    id: "documentdb-dsp-use2",
    service: "amazonDocumentDB",
    template: "documentDB",
    region: "us-east-2",
    fixture: "1 x db.r8g.12xlarge, Database Savings Plans, 1yr, No Upfront",
    specPath: "examples/documentdb-dsp.yaml",
    receiptPath: "receipts/p1-documentdb-dsp.json",
    expectedMonthlyCents: 386904,
    path: "native",
    oracle: "editor",
    notes:
      "the joined Database Savings Plans artifact offers the pricing model only for the instance types it prices (r8g here) and prices it from its own manifest: 5.30005152 x 730 = 3869.0376, rounded up to the cent like live `z`",
  },
  {
    id: "neptune-dsp-use2",
    service: "amazonNeptune",
    template: "template_0",
    region: "us-east-2",
    fixture: "1 x db.r7g.12xlarge Database Savings Plans 1yr No Upfront, 1 GB storage + 1 GB backup, no workbench",
    specPath: "examples/neptune-dsp.yaml",
    receiptPath: "receipts/p1-neptune-dsp.json",
    expectedMonthlyCents: 522955,
    path: "native",
    oracle: "editor",
    notes:
      "7.1636 x 730 = 5229.43 for the joined item, plus 0.10 storage and 0.021 backup; the strategy block reads (Database Savings Plans 1yr No Upfront)",
  },
  {
    id: "timestream-dsp-use2",
    service: "amazonTimestream",
    template: "AmazonTimestream",
    region: "us-east-2",
    fixture: "InfluxDB2 Multi-AZ read replica db.influx.12xlarge, Database Savings Plans 1yr No Upfront, no storage",
    specPath: "examples/timestream-dsp.yaml",
    receiptPath: "receipts/p1-timestream-dsp.json",
    expectedMonthlyCents: 670198,
    path: "native",
    oracle: "editor",
    notes:
      "the compute column form is disableCalculation, so the joined 4.5904 hourly rate feeds the template maths: 4.5904 x 2 nodes x 730 = 6701.984",
  },
  {
    id: "dms-dsp-use2",
    service: "awsDatabaseMigrationService",
    template: "awsDatabaseMigrationSvc",
    region: "us-east-2",
    fixture: "1 x c7i.12xlarge, Multiple AZ, Database Savings Plans 1yr No Upfront, 100 GB gp2 storage",
    specPath: "examples/dms-dsp.yaml",
    receiptPath: "receipts/p1-dms-dsp.json",
    expectedMonthlyCents: 451378,
    path: "native",
    oracle: "editor",
    notes:
      "6.136 x 730 = 4479.28 for the joined item plus 34.50 for 100 GB gp2 storage",
  },
  {
    id: "groups-support-business-use2",
    service: "group: Data -> Data Compute (S3 + Lambda)",
    template: "simpleStorageServiceClassesGroup + lambdaWithFreeTier",
    region: "us-east-2",
    fixture: "nested groups with Business Support+",
    specPath: "examples/groups-support.yaml",
    receiptPath: "receipts/p2-groups-support.json",
    expectedMonthlyCents: 1410,
    expectedSupportMonthlyCents: 2900,
    expectedRenderedMonthlyCents: 4310,
    path: "native",
    oracle: "none",
    notes: "support is recomputed by the share page; groups render as rows plus a tree",
  },
  {
    id: "remap-directory-service-use2",
    service: "aWSDirectoryService",
    template: "managedMicrosoftActiveDirectory + activeDirectoryConnecter + SimpleADirectoryConnecter",
    region: "us-east-2 (Simple AD in us-east-1)",
    fixture: "live defaults for all three templates: 1 directory, Enterprise, Large, Large",
    specPath: "examples/remap-constant-directory-service.yaml",
    receiptPath: "receipts/p1-remap-directory-service.json",
    expectedMonthlyCents: 51100,
    path: "native",
    oracle: "editor",
    notes:
      "remap.constant pins Directory Type, which has no form row: 292.00 Microsoft AD Enterprise (2 domain controllers x 730 x 0.20), 109.50 AD Connector Large, 109.50 Simple AD Large",
  },
  {
    id: "remap-mainframe-modernization-use2",
    service: "amazonMainframeModernization",
    template: "mainframeBluAge + mainframeMicroFocus",
    region: "us-east-2",
    fixture: "both children at live defaults: 1 instance of m5.large at 160 hours per month",
    specPath: "examples/remap-constant-mainframe-modernization.yaml",
    receiptPath: "receipts/p1-remap-mainframe-modernization.json",
    expectedMonthlyCents: 221760,
    path: "native",
    oracle: "editor",
    notes:
      "remap.constant pins Product Name (Blu Age Runtime / Enterprise Server / Enterprise Developer) and an unset instance count text input holds 1, like the live form: 2 x 49.60 + 2 x 888.00 + 342.40",
  },
  {
    id: "remap-chime-sdk-use1",
    service: "amazonChimeSdk",
    template: "ptsnAudio + sipTrunking",
    region: "us-east-1",
    fixture: "1 DID and 2 toll-free numbers, 100 joins at 100 minutes, 50 toll-free joins at 60 minutes, SIP 2 numbers",
    specPath: "examples/remap-constant-chime-sdk.yaml",
    receiptPath: "receipts/p1-remap-chime-sdk.json",
    expectedMonthlyCents: 395597,
    path: "native",
    oracle: "editor",
    notes:
      "remap.constant pins NumberType (DDI / Toll Free) and CallType (SMA Local / SMA Outbound / SMA Toll-Free); the unset countries take the live first-offered values Australia and Andorra",
  },
  {
    id: "remap-primary-translate-use2",
    service: "amazonTranslate",
    template: "realTimeDocumentTranslation",
    region: "us-east-2",
    fixture: "1 million characters at the default document type",
    specPath: "examples/remap-primary-translate.yaml",
    receiptPath: "receipts/p1-remap-primary-translate.json",
    expectedMonthlyCents: 1500,
    path: "native",
    oracle: "editor",
    notes:
      "the declared default FileType=Basic is the remap price token, so the primary selector resolves to the offered label Basic - Text, HTML and the token builder maps it back to Basic: 1 x 15.00",
  },
  {
    id: "w10-step1-simple-services-use2",
    service:
      "amazonAppStream + amazonElasticGraphics + amazonElasticVMwareService + amazonGameLift + amazonGameLiftStreams + amazonManagedBlockchain + amazonMemoryDbForRedis + simSpaceWeaver",
    template: "one live default template per service",
    region: "us-east-2 (amazonManagedBlockchain in us-east-1)",
    fixture: "one nonzero configuration per service; column forms use the live aggregation labels",
    specPath: "examples/w10-step1-simple.yaml",
    receiptPath: "receipts/p1-w10-simple.json",
    expectedMonthlyCents: 1005823,
    path: "native",
    oracle: "editor",
    notes:
      "first rendered proof for the eight simple P1 services; EVS takes the live i4i.metal and BYO-VCF defaults, MemoryDB exercises both the cluster and data-tiering column forms",
  },
  {
    id: "w10-step1-selector-children-use2",
    service:
      "amazonEmrOnEks + amazonEmrServerless + webRtcMedia + chimeSdkMessaging + chimeSdkCallAnalyticsAndRecording + standardRealTimeTranslation + standardBatchTranslation + activeCustomBatchTranslation",
    template: "one live default template per child",
    region: "us-east-2 (Chime SDK and Active Custom Translation in us-east-1)",
    fixture: "one nonzero configuration per child; completes the EMR, Chime SDK, and Translate declared-child sets",
    specPath: "examples/w10-step1-selector-children.yaml",
    receiptPath: "receipts/p1-w10-selector-children.json",
    expectedMonthlyCents: 21730,
    path: "native",
    oracle: "editor",
    notes:
      "EMR master/core/task, Chime PSTN/SIP, and Translate document children already had receipts; this closes the remaining served children so each parent rollup can clear",
  },
  {
    id: "w10-step1-dynamodb-children-use2",
    service:
      "dynamoDbOnDemand + amazonDynamoDbProvisionedThroughputCapacity + amazonDynamoDbStreams + dynamoDbBackup + dynamoDbChangeDateCapture + dynamoDbDataExportToAmazonS3 + dynamoDbDataImportFromAmazonS3",
    template: "one live default template per child",
    region: "us-east-2",
    fixture: "100 GB storage and 100 reads/writes per second, 1M stream reads, 100 GB backup/export/import",
    specPath: "examples/w10-step1-dynamodb.yaml",
    receiptPath: "receipts/p1-w10-dynamodb.json",
    expectedMonthlyCents: 31830,
    expectedUpfrontCents: 18000,
    path: "native",
    oracle: "editor",
    notes:
      "completes the DynamoDB served-child set around the existing DAX receipt; provisioned capacity keeps the live default reserved-capacity terms",
  },
  {
    id: "w10-step1-lightsail-children-use2",
    service:
      "lightsailVirtualServers + lightsailManagedDatabases + lightsailContainers + lightsailObjectStorage + lightsailCdn + lightsailLoadBalancer + lightsailBlockStorage + lightsailDataTransfer",
    template: "one live default template per child",
    region: "us-east-2",
    fixture: "one server, one database, one container, one object bundle, CDN bundle, load balancer hours, block storage, 1 TB outbound",
    specPath: "examples/w10-step1-lightsail.yaml",
    receiptPath: "receipts/p1-w10-lightsail.json",
    expectedMonthlyCents: 14381,
    path: "native",
    oracle: "editor",
    notes:
      "the CDN child renders 0.00 because its definition carries no priced meter; every other child is nonzero",
  },
  {
    id: "w10-step1-omics-children-us2-use1",
    service: "omicsWorkflows + omicsReady2RunWorkflows + omicsStorage + omicsAnalytics",
    template: "one live default template per child",
    region: "us-east-2 (Ready2Run, Storage, and Analytics in us-east-1)",
    fixture: "10 tasks x 1 hour, one Ready2Run AlphaFold run, 30 gigabases, 100 GB variant and annotation stores",
    specPath: "examples/w10-step1-omics.yaml",
    receiptPath: "receipts/p1-w10-omics.json",
    expectedMonthlyCents: 1576,
    path: "native",
    oracle: "editor",
    notes:
      "Ready2Run, Storage, and Analytics have no us-east-2 meters, so those children use us-east-1; the private workflow stays in us-east-2",
  },
  {
    id: "w10-step1-sagemaker-children-use2",
    service: "amazonSageMaker and its 15 served children",
    template: "amazonSageMakerClassesGroup",
    region: "us-east-2",
    fixture: "one nonzero configuration for every served SageMaker child, rendered as one parent service",
    specPath: "examples/w10-step1-sagemaker-parent.yaml",
    receiptPath: "receipts/p1-w10-sagemaker.json",
    expectedMonthlyCents: 70216,
    expectedUpfrontCents: 100,
    path: "native",
    oracle: "editor",
    notes:
      "the parent form carries all 15 children in one estimate; a 15-service top-level estimate is truncated by the live page at 10 rows, so the parent shape is what makes the full set renderable",
  },
  {
    id: "p0-ec2-advanced-use2",
    service: "ec2Enhancement (4 rows: compute savings, on-demand, standard reserved, and compute savings with EBS and detailed monitoring)",
    template: "template",
    region: "us-east-2",
    fixture:
      "t4g.nano at the live defaults: compute savings 3yr no upfront, on-demand, standard reserved 1yr all upfront, and compute savings with 100 GB gp3 and detailed monitoring",
    specPath: "examples/ec2-advanced.yaml",
    receiptPath: "receipts/p0-ec2-advanced.json",
    expectedMonthlyCents: 1623,
    expectedUpfrontCents: 2200,
    path: "native",
    oracle: "editor",
    notes:
      "four EC2 advanced-pricing strategies in one estimate; the editor recompute agrees row by row (1.53, 3.07, 22.00 upfront, 11.63). eC2Next shares the same maths but has no live page; its native figures and the reason are in receipts/ec2-next-render-probe.json",
  },
  {
    id: "w49-ec2-dedicated-tenancy-use2",
    service: "ec2Enhancement (tenancy=host: two c5 On-Demand hosts with gp3, and one a1 Standard Reserved 3yr Partial Upfront host)",
    template: "template",
    region: "us-east-2",
    fixture:
      "the dedicated-host configuration live writes under ec2Enhancement with tenancy=host: c5 On-Demand, 2 hosts, 2,924 GB gp3 at 5,000 IOPS and 125 MB/s (live's own bulk-import row, 5,402.20) and a1 Standard Reserved 3yr Partial Upfront (0.09/hour plus the 2,359 upfront record)",
    specPath: "examples/ec2-dedicated-hosts.yaml",
    receiptPath: "receipts/ec2-dedicated-hosts-tenancy.json",
    expectedMonthlyCents: 546790,
    expectedUpfrontCents: 235900,
    path: "native",
    oracle: "editor",
    notes:
      "this receipt proves an ec2Enhancement row, not an amazonEc2DedicatedHosts row: live never writes a dedicated-host estimate under the retired code (receipts/probes/w46-amazon-ec2-dedicated-hosts-live-writes.json), so the reachable surface is ec2Enhancement with tenancy=host, priced from the dedicatedhost-calc PLC_2.0 records. The editor recompute returns live's own 5,402.20 for the c5 row and 65.70 / 2,359.00 upfront for the a1 reservation. Host compute-savings plans still refuse: dedicatedhost-calc publishes OnDemand and Reserved records only, so live's 75.19 compute-savings default is not reproducible from any served host rate",
  },
  {
    id: "w10-step2-rds-family-use2",
    service:
      "amazonAuroraMySQLCompatible + amazonRDSAuroraPostgreSQLCompatibleDB + amazonRDSMariaDB + amazonRDSMySQLDB + amazonRDSPostgreSQLDB + amazonRdsCustomForSqlServer + amazonRdsForDb2 + amazonRdsForOutposts",
    template: "one live default template per service",
    region: "us-east-2",
    fixture: "one editor recompute per RDS family row; db.t3.medium Aurora, db.t3.micro engines, db.m5.large Custom SQL Server, db.m6i.large Db2, db.m5.large Outposts",
    specPath: "examples/w10-step2-rds.yaml",
    receiptPath: "receipts/p0-w10-rds-family.json",
    expectedMonthlyCents: 75629,
    expectedUpfrontCents: 113827,
    path: "native",
    oracle: "editor",
    notes:
      "replaces the shared sim-top-services evidence for seven RDS rows and adds RDS on Outposts; RDS for SQL Server is not in this receipt because its editor recompute mismatches the native license line",
  },
  {
    id: "w11-rds-sqlserver-pricing-use2",
    service: "amazonRDSForSQLServer",
    template: "rdsForOracle",
    region: "us-east-2",
    fixture:
      "db.m5.large Standard with live defaults (724.71); the same row with proxy/insights off and 20 GB storage (715.51); db.t3.small Express (34.42)",
    specPath: "examples/w11-sqlserver-pricing.yaml",
    receiptPath: "receipts/w11-sqlserver-pricing.json",
    expectedMonthlyCents: 147464,
    path: "native",
    oracle: "editor",
    notes:
      "hidden inputs are absent from state so the gp3 baseline subtraction is suppressed, and a utilization row without a selector id does not export hours; both match the editor recompute and remove the negative licence/storage credit",
  },
  {
    id: "w11-medialive-output-use2",
    service: "mediaLiveInput1 + mediaLiveOutput1",
    template: "emlInputs + emlOutputs1Template",
    region: "us-east-2",
    fixture:
      "one AVC SD input; On Demand/AVC/Standard output at the SD 258.42 and HD 643.86 rows",
    specPath: "examples/w11-medialive-output.yaml",
    receiptPath: "receipts/w11-medialive-output.json",
    expectedMonthlyCents: 98988,
    path: "native",
    oracle: "editor",
    notes:
      "the form export is evaluated before an input declared earlier, so the On Demand active-hours row stays visible and each output bills price x 730",
  },
  {
    id: "w11-mediaconvert-tiers-use2",
    service: "outputConfiguration1",
    template: "elementalMediaConvert_Outputs",
    region: "us-east-2",
    fixture: "1,000 minutes per month on the Basic tier (30.00) and the Professional tier (48.00)",
    specPath: "examples/w11-mediaconvert-tiers.yaml",
    receiptPath: "receipts/w11-mediaconvert-tiers.json",
    expectedMonthlyCents: 7800,
    path: "native",
    oracle: "editor",
    notes:
      "the hidden Professional add-on dropdowns are absent from state, so concatenate skips them and pricingComboV2 bills 0 instead of demanding a label",
  },
  {
    id: "w11-workspaces-pools-use2-use1",
    service:
      "workSpacesPools + amazonWorkspaces + workSpacesCore + workSpacesInstances",
    template: "WorkSpacesPools + workspaces + workspacesInstances",
    region: "us-east-2 (WorkSpaces Pools in us-east-1)",
    fixture:
      "Personal Monthly 33.00 and Hourly 55.25, Core Bundles 29.00, Core Managed Instances 2,180.33, Pools 100 users over 5 days x 8 hours 1,767.50",
    specPath: "examples/w11-workspaces-pools.yaml",
    receiptPath: "receipts/w11-workspaces-pools.json",
    expectedMonthlyCents: 406508,
    path: "native",
    oracle: "editor",
    notes:
      "proves the fourth served WorkSpaces child so the parent rollup is whole; Pools has no us-east-2 price map, so that row uses us-east-1",
  },
  {
    id: "w13-medialive-addons-anywhere-use2",
    service: "mediaLiveAudioAddOns + mediaLiveAnywhereChannel",
    template: "emlAddOnFunctions + medialiveanywhere",
    region: "us-east-2",
    fixture:
      "Advanced Audio add-on, 1 channel x 730 On Demand hours (219.00); MediaLive Anywhere, 2 channels x 730 hours at Up to AVC-SD (97.53)",
    specPath: "examples/w13-medialive-addons-and-anywhere.yaml",
    receiptPath: "receipts/w13-medialive-addons-anywhere.json",
    expectedMonthlyCents: 31653,
    path: "native",
    oracle: "probe",
    notes:
      "proves the two awsElementalMediaLive children the w11-medialive-output receipt does not cover, so all four served children hold a receipt; each child's own figure is on its native row",
  },
  {
    id: "w13-mediaconvert-output2-use2",
    service: "outputConfiguration2",
    template: "elementalMediaConvert_Outputs",
    region: "us-east-2",
    fixture: "1,000 minutes per month on the Basic tier (30.00)",
    specPath: "examples/w13-mediaconvert-output2.yaml",
    receiptPath: "receipts/w13-mediaconvert-output2.json",
    expectedMonthlyCents: 3000,
    path: "native",
    oracle: "editor",
    notes:
      "proves the second elementalMediaConvert child; the Basic tier export needs its own usage input, without it both hidden usage rows stay empty and the row prices 0.00",
  },
  {
    id: "fallback-mediatailor-channel-hours-use2",
    service: "awsElementalMediaTailor",
    template: "mediaTailor",
    region: "us-east-2",
    fixture: "730 basic plus 730 standard channel assembly hours",
    specPath: "examples/fallback-mediatailor-channel-hours.yaml",
    receiptPath: "receipts/fallback-mediatailor-channel-hours-use2.json",
    expectedMonthlyCents: 32850,
    path: "native",
    oracle: "editor",
    notes:
      "fallback MediaTailor channel hours fixture: the two ad-insertion tiers are labels no price file carries and price 0 through the tier fallback, so the 1,460 channel hours bill 328.50 and the editor recompute agrees",
  },
  {
    id: "publish2-fallback-cognito-lite-use2",
    service: "amazonCognito (Lite tier)",
    template: "Cognito",
    region: "us-east-2",
    fixture: "200,000 MAU on the Lite tier with advanced security features; GovCloud-only meters left at their live zero",
    specPath: "examples/fallback-cognito-lite-mau.yaml",
    receiptPath: "receipts/fallback-cognito-lite-mau.json",
    expectedMonthlyCents: 720500,
    path: "native",
    oracle: "editor",
    notes:
      "fallback slice: the four GovCloud-only limited-use tier meters resolve through the tier fallback; fixture is examples/fallback-cognito-lite-mau.yaml",
  },
  {
    id: "publish2-w23-sns-children-use2",
    service: "standardTopics + fifoTopics",
    template: "sns_t1, sns_t2",
    region: "us-east-2",
    fixture: "Standard topics at 10M requests/month with 1M HTTP, email, SQS, and Lambda notifications; FIFO topics at 10M requests/month with 4 KB messages, 10 subscriptions",
    specPath: "examples/w23-amazonSimpleNotificationService-children.yaml",
    receiptPath: "receipts/w23-amazonSimpleNotificationService-children.json",
    expectedMonthlyCents: 3513,
    path: "native",
    oracle: "editor",
    notes:
      "w23 selector child proof: both served children of amazonSimpleNotificationService are their own rows; fixture is examples/w23-amazonSimpleNotificationService-children.yaml",
  },
  {
    id: "prep-a-01-slice-a-use1-use2",
    service:
      "amazonCodeWhisperer + amazonTranscribeMedical + amazonDetective + amazonFileCache + amazonWorkmail + awsResilienceHub + awsServiceCatalog + awsCodeDeploy + amazonIVSChat + amazonLookoutForMetrics",
    template: "one live default template per service",
    region: "us-east-2 (CodeWhisperer, WorkMail, and IVS Chat in us-east-1)",
    fixture:
      "10 Q Developer users, 20 medical minutes, 20 MB Detective ingest, 3,600 GB File Cache, 20 WorkMail users, 10 Resilience Hub apps, 10 Service Catalog calls, CodeDeploy defaults, 20 IVS messages, and 20 Lookout for Metrics measures",
    specPath: "examples/prep-a-01.yaml",
    receiptPath: "receipts/prep-a-01.json",
    expectedMonthlyCents: 551036,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice A bundle, examples/prep-a-01.yaml; the ten rows price 190.00, 1.50, 0.04, 4,788.00, 80.00, 150.00, 0.01, 0.80, 0.01, and 300.00 monthly",
  },
  {
    id: "w25-iot-sitewise-retrieval-use2",
    service: "awsIoTSiteWise",
    template: "template_0",
    region: "us-east-2",
    fixture:
      "20 daily measurements, 20 tags, 20-second data availability, 20-minute buffer, 20 egress-API messages and 20 API-call messages per day, 20 computations, 20 GB warm storage, 20 monitor users, 20 egress",
    specPath: "examples/fallback-iot-sitewise-retrieval.yaml",
    receiptPath: "receipts/fallback-iot-sitewise-retrieval.json",
    expectedMonthlyCents: 22496,
    path: "native",
    oracle: "editor",
    notes:
      "the data-scanned meter D1R2tngjtI8XTcSW_lOEhyE0vQe8-Mcg1RHAhU_EjKo is published in 10 of the file's 12 buckets and not in Ohio, so the SQL-retrieval input is hidden and its price line bills 0; 4.96 ingestion/retrieval/computations/warm-storage plus 200.00 monitor and 20.00 egress",
  },
  {
    id: "w25-quicksight-readers-authors-spice-use2",
    service: "amazonQuickSightReadersAuthorsSpice",
    template: "userPricing",
    region: "us-east-2",
    fixture: "10 readers, 1 author on the annual subscription, 10 GB SPICE",
    specPath: "examples/fallback-quicksight-readers-authors-spice.yaml",
    receiptPath: "receipts/fallback-quicksight-readers-authors-spice.json",
    expectedMonthlyCents: 4800,
    path: "native",
    oracle: "editor",
    notes:
      "the Reader Pro session meter gTW3i2vNM59sbhcRULanvk27gYbnU-Y2B56O9WxJb2Y and the Author Pro meter u8TevJXrKYu8N2aQZp36SeenZ27ZLRTU4FNXulFc5Fw are published in 10 of 27 buckets and not in Ohio, so both price lines bill 0 and live hides the Reader Pro input; 10 readers x 3.00 plus one annual author x 18.00",
  },
  {
    id: "w25-nova-lite-customization-use2",
    service: "novaLite",
    template: "template_bedrock",
    region: "us-east-2",
    fixture: "10 million input tokens and 5 million output tokens on demand",
    specPath: "examples/fallback-nova-lite-customization.yaml",
    receiptPath: "receipts/fallback-nova-lite-customization.json",
    expectedMonthlyCents: 180,
    path: "native",
    oracle: "editor",
    notes:
      "the training meter 9LStqi_TBQmlqsITzSqEdNbFOWhYsIRmuj_WSYtjC2o is published in one bucket of 36 (US East N. Virginia), so the Model Customization and Customization - Storage cards are absent in Ohio exactly as live hides them; 10M input x 0.06 plus 5M output x 0.24",
  },
  {
    id: "fallback-firewall-manager-full-use2",
    service: "awsFirewallManager",
    template: "template_firewallmanager",
    region: "us-east-2",
    fixture:
      "2 protection policies, 5 accounts, 1,000 config items, 1,000 rule evaluations, 1 Network Firewall endpoint at 730 hours and 100 GB, 2 WACLs x 5 rules, 2 domains, 10M DNS queries, 200 TB ELB, 200 TB Elastic IP, 5 security groups",
    specPath: "examples/fallback-firewall-manager-full.yaml",
    receiptPath: "receipts/fallback-firewall-manager-full.json",
    expectedMonthlyCents: 1955685,
    path: "native",
    oracle: "editor",
    notes:
      "the Shield Advanced subscription meter 1US4UFGAZu80jiSAQZ4GlAqvMRPp_PUzac9A01CbjNI is published only as a \"<id> V1\" key that live itself ignores, so it bills 0 and the page prints no 3,000.00 line; the tier bands price through the tier fallback",
  },
  {
    id: "fallback-transcribe-batch-minutes-use2",
    service: "amazonTranscribe",
    template: "template",
    region: "us-east-2",
    fixture: "100 standard batch minutes, 100 redaction minutes, 100 Custom Language Model minutes",
    specPath: "examples/fallback-transcribe-batch-minutes.yaml",
    receiptPath: "receipts/fallback-transcribe-batch-minutes.json",
    expectedMonthlyCents: 60,
    path: "native",
    oracle: "editor",
    notes:
      "four absent singlePricePoint meters (batch CLM XC42fGFbdS2iKyuZuxRZ-FtqrCej3FW21HFWnKO5OoA, batch redaction, streaming CLM, streaming redaction) bill 0 with no line printed, as live does; the standard batch line bills 6,000 seconds x 0.0001",
  },
  {
    id: "rds-native2-use2",
    service: "amazonRdsForOracle + amazonRdsCustomForOracle",
    template: "rdsForOracle + rdsForCustom",
    region: "us-east-2",
    fixture:
      "One db.m5.large node per engine, Single-AZ On-Demand: Oracle Standard Two with the licence included on gp3, and RDS Custom for Oracle Enterprise on gp2, each with 100 GB of storage, 50 GB of additional backup storage, and Database Insights on the standard engine",
    specPath: "examples/rds-native2.yaml",
    receiptPath: "receipts/rds-native2.json",
    expectedMonthlyCents: 52014,
    path: "native",
    oracle: "editor",
    notes:
      "the two RDS Oracle services were proved by receipts/rds-native2.json and no ledger entry declared it, so the tracker's reverify column read unmapped for both. The fixture was reconstructed from that receipt's own config summaries and reproduces 354.24 + 165.90 = 520.14 exactly; the receipt predates payloadVersion 2, so its check compares native facts rather than the priced-configuration hash",
  },
  {
    id: "fallback-acm-api-calls-use2",
    service: "amazonCertificateManager",
    template: "Certificate_Manager",
    region: "us-east-2",
    fixture: "20,000 API calls per month",
    specPath: "examples/fallback-acm-api-calls.yaml",
    receiptPath: "receipts/fallback-acm-api-calls.json",
    expectedMonthlyCents: 50,
    path: "native",
    oracle: "editor",
    notes:
      "the pricing file's free-tier meter is keyed differently from the definition's input, so the tier fallback prices the call at 0.00 and the live page then renders 0.50 for 20,000 calls; the editor recompute confirms it",
  },  {
    id: "prep-b-07-use2",
    service:
      "s3Files + s3ExpressOneZone + s3ObjectLambda + the five Comprehend Medical APIs + snowballEdgeStorageOptimizedDataTransferOnly",
    template: "s3files + s3expressonezone + template_0 (seven rows)",
    region: "us-east-2",
    fixture:
      "P3 slice B bundle 07: 1 TB S3 Files bucket, 100 GB S3 Express One Zone, 10,000 S3 Object Lambda requests, five medical APIs at 100 documents and 500 characters, one Snowball Edge",
    specPath: "examples/prep-b-07.yaml",
    receiptPath: "receipts/prep-b-07-use2.json",
    expectedMonthlyCents: 3497,
    expectedUpfrontCents: 30300,
    path: "native",
    oracle: "editor",
    notes:
      "Prep B 07 fixture: nine rows; only the Snowball Edge Storage Optimized Data Transfer Only row is upfront, at 303.00",
  },
  {
    id: "w23-awstransfer-sftp-children-use2",
    service: "as2 + sftp + ftps + ftp + webApps (AWS Transfer Family children)",
    template:
      "awsTransferForAS2 + awsTransferForSFTP + awsTransferForFTPS + awsTransferForFTP + awsTransferForWebApps",
    region: "us-east-2",
    fixture:
      "one estimate carrying all five served aWSTransferForSFTP children so each child's own native row is recorded",
    specPath: "examples/w23-aWSTransferForSFTP-children.yaml",
    receiptPath: "receipts/w23-awstransfer-sftp-children-use2.json",
    expectedMonthlyCents: 609210,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof for aWSTransferForSFTP; AS2 2.00, SFTP 232.10, FTPS and FTP 2,199.00 each, web apps 1,460.00",
  },
  {
    id: "w23-comprehend-medical-children-use2",
    service:
      "medicalNamedEntityAndRelationshipExtractionNeReApi + medicalProtectedHealthInformationDataExtractionAndIdentificationPhIdApi + medicalIcd10CmOntologyLinkingApi + medicalSystematizedNomenclatureOfMedicineClinicalTermsSnomedCtApi + medicalRxNormOntologyLinkingApi",
    template: "template_0 (five rows)",
    region: "us-east-2",
    fixture:
      "one estimate carrying all five served amazonComprehendMedical children at 100 documents and 100 characters each",
    specPath: "examples/w23-amazonComprehendMedical-children.yaml",
    receiptPath: "receipts/w23-comprehend-medical-children-use2.json",
    expectedMonthlyCents: 197,
    path: "native",
    oracle: "editor",
    notes: "W23 selector child proof for amazonComprehendMedical; completes the served-child set",
  },
  {
    id: "w23-elb-children-use2",
    service:
      "applicationLoadBalancer + networkLoadBalancer + gatewayLoadBalancer + classicLoadBalancer",
    template: "template_0 (four rows)",
    region: "us-east-2",
    fixture:
      "one estimate carrying all four served elasticLoadBalancing children at 1 load balancer and 100 GB processed each",
    specPath: "examples/w23-elasticLoadBalancing-children.yaml",
    receiptPath: "receipts/w23-elb-children-use2.json",
    expectedMonthlyCents: 249844,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof for elasticLoadBalancing; ALB 746.43, NLB 585.83, GWLB 563.93, CLB 602.25",
  },
  {
    id: "w23-iot-core-children-use2",
    service: "awsIoTCoreMqtt + awsIoTCoreHttp + awsIoTCoreLoRaWan",
    template: "iotAllPricing + template_0 (two rows)",
    region: "us-east-2 (MQTT and HTTP in us-east-1)",
    fixture:
      "one estimate carrying all three served awsIoTCore children at 100 devices, 1000 messages, 100 shadow operations, 100 registry requests and 10 rules",
    specPath: "examples/w23-awsIoTCore-children.yaml",
    receiptPath: "receipts/w23-iot-core-children-use2.json",
    expectedMonthlyCents: 57,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof for awsIoTCore; LoRaWAN prices 0.00 at the live defaults because its message, shadow, request and rules meters are all zero",
  },
  {
    id: "prep-c-21-bedrock-amazon-use2",
    service: "amazon (Amazon Bedrock Amazon models)",
    template: "Amazon",
    region: "us-east-2",
    fixture:
      "Slice C solo estimate for the Bedrock Amazon model page: 10 requests per minute, 1000 input and 500 output tokens per request on the geo cross-region config",
    specPath: "examples/prep-c-21-bedrock-amazon.yaml",
    receiptPath: "receipts/prep-c-21-bedrock-amazon-use2.json",
    expectedMonthlyCents: 12528,
    path: "native",
    oracle: "editor",
    notes:
      "Prep C 21 fixture: 390 components; the geo cross-region branch of this page reads the *geoStan input ids",
  },
  {
    id: "prep-c-16-bedrock-meta-use2",
    service: "meta (Amazon Bedrock Meta models)",
    template: "meta",
    region: "us-east-2",
    fixture:
      "Slice C solo estimate for the Bedrock Meta model page: 10 requests per minute, 1000 input and 500 output tokens per request on the geo cross-region config",
    specPath: "examples/prep-c-16-bedrock-meta.yaml",
    receiptPath: "receipts/prep-c-16-bedrock-meta-use2.json",
    expectedMonthlyCents: 6984,
    path: "native",
    oracle: "editor",
    notes:
      "Prep C 16 fixture: 126 components, too large to bundle, so it gets its own estimate and one geo cross-region config",
  },
  {
    id: "prep-a-02-use2-use1",
    service:
      "awsCloudHsm + awsPaymentCryptography + awsCostExplorer + awsApplicationMigrationSvc + awsTelcoNetworkBuilder + awsAppFabric + awsCodePipeline + awsSecretsManager + aWSDataSync + awsIoTFleetWise",
    template: "awsCloudhsm, template_0, template, awscodepipeline, awssecretsmanager, dataSync",
    region: "us-east-2 (Cost Explorer, Telco Network Builder, AppFabric, IoT FleetWise in us-east-1)",
    fixture:
      "prep-a-02: 20 hsm1.medium + 20 hsm2m.medium HSMs, 100,000 Payment Cryptography requests and 10 keys, 20 Cost Explorer requests and 20 UsageRecords, 20 MGN servers x 20 hours, 1 Telco network function and 1 API request, 100 AppFabric users and 5 applications, 20 V1 pipelines and 20 V2 minutes, 1 secret over 30 days and 1 API call, 10 GB DataSync, 1 vehicle at 10,000 messages per day",
    specPath: "examples/prep-a-02.yaml",
    receiptPath: "receipts/prep-a-02.json",
    expectedMonthlyCents: 4271641,
    path: "native",
    oracle: "editor",
    notes:
      "prep-a-02: the MGN row now charges nothing because 20 hours per server never reaches the 2,160 free hours, so the free-tier subtraction our engine was missing is proved; the pre-fix failing receipt is kept at receipts/prep-a-02-mgn-defect.json (16.80 against the editor's 0.00)",
  },
  {
    id: "prep-b-04-use2-use1",
    service:
      "awsGlueCrawlers + awsGlueDataCatalogOptimization + awsGlueDataCatalogStatistics + awsGlueDataCatalogStorageRequests + awsGlueDataBrewInteractiveSessions + awsGlueEtlForRayJobsAndInteractiveSessions + awsGlueEtlJobsMemoryOptimizedWorkers + awsEtlJobsFlexExecutionOption + awsSystemsManagerOpsCenter + awsSystemsManagerDistributor",
    template: "glueCrawlers, glueOptimization, glueDataCatalog, glueDataBrew, template_0, smOpsCenter, smDistributor",
    region: "us-east-2 (Glue ETL for Ray in us-east-1)",
    fixture:
      "prep-b-04: 1 crawler at 10 minutes, 2 optimization and 2 statistics workers at 10 minutes, 10 million stored objects and 10 million access requests, DataBrew 1 session over 5 nodes, Ray 6 M-DPUs for 10 minutes plus 5 session M-DPUs for 10 minutes, memory-optimized Spark 10 M-DPUs and 5 session M-DPUs for 10 minutes, Flex 10 DPUs, 100 OpsItems and 1,000 API requests, 10 third-party packages of 1 GB with 1,000 API requests and 1 out-of-region install",
    specPath: "examples/prep-b-04.yaml",
    receiptPath: "receipts/prep-b-04.json",
    expectedMonthlyCents: 12424,
    path: "native",
    oracle: "editor",
    notes:
      "prep-b-04: Glue data plane and Systems Manager duration math; the Glue version dropdowns use hashed metered unit ids, so those two rows go first if the page disagrees",
  },
  {
    id: "prep-c-03-backup-size-two-use2",
    service:
      "auroraDsqlBackup + backupDynamoDb + sapHanaBackup + amazonEfsBackup + timestreamBackup + vMwareBackup + rdsBackup",
    template: "ddbBackup, saphanaBackup, efsBackup, TsBackup, vmwareBackup, rdsBackup",
    region: "us-east-2",
    fixture:
      "prep-c-03-backup-size-two: 100 GB of primary data in every backup child with the template's default change rate and warm/cold retention",
    specPath: "examples/prep-c-03-backup-size-two.yaml",
    receiptPath: "receipts/prep-c-03-backup-size-two.json",
    expectedMonthlyCents: 354046,
    path: "native",
    oracle: "editor",
    notes:
      "prep-c-03-backup-size-two: the same data-size input across seven backup children, so a shared data-size or retention reading shows up as a wrong row",
  },
  {
    id: "prep-c-12-professional-services-use2",
    service: "awsProfessionalServices (proServeYear1Cost..proServeYear5Cost)",
    template: "awsProServeSelector",
    region: "us-east-2",
    fixture:
      "prep-c-12-professional-services: one ProServe unit per year child over the August 1 2024 to Jul 31 2025 service year",
    specPath: "examples/prep-c-12-professional-services.yaml",
    receiptPath: "receipts/prep-c-12-professional-services.json",
    expectedMonthlyCents: 0,
    path: "native",
    oracle: "editor",
    notes:
      "prep-c-12-professional-services: the five year children bill into Year 1..Year 5 columns at 16,652.00 each and live renders no total for them either, so 0.00 monthly is live's own answer to the custom-cost-type question",
  },
  {
    id: "prep-c-18-bedrock-qwen-use2",
    service: "qwen",
    template: "qwen",
    region: "us-east-2",
    fixture:
      "prep-c-18-bedrock-qwen: Geo Cross Region Inference, On Demand Standard, 10 requests per minute for 8 hours, 1,000 input and 500 output tokens per request",
    specPath: "examples/prep-c-18-bedrock-qwen.yaml",
    receiptPath: "receipts/prep-c-18-bedrock-qwen.json",
    expectedMonthlyCents: 9504,
    path: "native",
    oracle: "editor",
    notes:
      "prep-c-18-bedrock-qwen: two variant-mapping substitutions on the Lite marketplace input and output meters",
  },
  {
    id: "prep-c-23-workflow3-use2",
    service: "workflow3",
    template: "abc",
    region: "us-east-2",
    fixture:
      "prep-c-23-workflow3: 10 requests per minute for 8 hours, 1,000 input and 500 output tokens per request",
    specPath: "examples/prep-c-23-workflow3.yaml",
    receiptPath: "receipts/prep-c-23-workflow3.json",
    expectedMonthlyCents: 118800,
    path: "native",
    oracle: "editor",
    notes:
      "prep-c-23-workflow3: three variant-mapping substitutions on the Lite and marketplace token meters",
  },
  {
    id: "w23-amazonBedrockAgentCore-children-use2",
    service:
      "agentCoreRuntime + agentCoreGateway + agentCoreIdentity + agentCoreBrowserTools + agentCoreCodeInterpreter + agentCoreMemory + agentCoreObservability",
    template: "template_0",
    region: "us-east-2",
    fixture:
      "w23-amazonBedrockAgentCore-children: 10,000 sessions at 300 seconds with 10% I/O wait, 2 vCPU and 8 GB for Runtime, Browser and Code Interpreter; 100 sessions for Gateway and Identity; 100 GB of observability logs and spans",
    specPath: "examples/w23-amazonBedrockAgentCore-children.yaml",
    receiptPath: "receipts/w23-amazonBedrockAgentCore-children.json",
    expectedMonthlyCents: 30254,
    path: "native",
    oracle: "editor",
    notes:
      "w23-amazonBedrockAgentCore-children: all 7 served children as their own rows, so the parent selector's rollup is whole",
  },
  {
    id: "w23-amazonQuickSight-children-use1-use2",
    service: "amazonQuickSightReadersAuthorsSpice + amazonQuickSightAnomalyDetection",
    template: "userPricing, template_0",
    region: "us-east-1 (alerts and anomaly detection in us-east-2)",
    fixture:
      "w23-amazonQuickSight-children: 10 Readers, 2 Authors, 100 GB SPICE, 100 metrics per month",
    specPath: "examples/w23-amazonQuickSight-children.yaml",
    receiptPath: "receipts/w23-amazonQuickSight-children.json",
    expectedMonthlyCents: 9645,
    path: "native",
    oracle: "editor",
    notes:
      "w23-amazonQuickSight-children: both served children of the QuickSight selector as their own rows",
  },
  {
    id: "w23-awsBackup-children-1-use2",
    service:
      "amazonEfsBackup + vMwareBackup + timestreamBackup + storageGatewayBackup + fsxBackup + s3Backup + redshiftBackup + rdsBackup",
    template:
      "efsBackup, vmwareBackup, TsBackup, sgwBackup, fsxBackup, sssBackup, redshiftBackup, rdsBackup",
    region: "us-east-2",
    fixture:
      "w23-awsBackup-children-1: the first 8 of the selector's 15 served backup children, 100 GB each with the template's default change rate and retention",
    specPath: "examples/w23-awsBackup-children-1.yaml",
    receiptPath: "receipts/w23-awsBackup-children-1.json",
    expectedMonthlyCents: 38946,
    path: "native",
    oracle: "editor",
    notes:
      "w23-awsBackup children half 1 of 2; the page keeps 10 rows, so the 15-child proof is split 8 and 7 (389.46 + 3,473.87 = 3,863.33, the unsplit fixture's total)",
  },
  {
    id: "w23-awsBackup-children-2-use2",
    service:
      "ebsBackup + backupDynamoDb + auroraBackup + neptuneBackup + docDbBackup + sapHanaBackup + auroraDsqlBackup",
    template: "ebsBackup, ddbBackup, AuroraBackup, neptuneBackup, docdbBackup, saphanaBackup",
    region: "us-east-2",
    fixture:
      "w23-awsBackup-children-2: the last 7 of the selector's 15 served backup children, 100 GB each with the template's default change rate and retention",
    specPath: "examples/w23-awsBackup-children-2.yaml",
    receiptPath: "receipts/w23-awsBackup-children-2.json",
    expectedMonthlyCents: 347387,
    path: "native",
    oracle: "editor",
    notes:
      "w23-awsBackup children half 2 of 2; these carry the five rows the unsplit 15-row fixture could never show (2,092.78 of invisible cost) plus EBS Backup and DynamoDB Backup",
  },
  {
    id: "prep-b-01-slice-b-use1-use2",
    service:
      "appSyncApiCall + novaReel + rekognitionFaceLiveness + s3AccessGrants + justInTimeNodeAccess + textEmbeddings + titanTextEmbeddingsV2 + amazonQuickSightAnomalyDetection + webApps + awsSystemsManagerIncidentManager",
    template: "one live default template per service",
    region: "us-east-2 (Nova Reel, Face Liveness, and Titan Text Embeddings in us-east-1)",
    fixture:
      "1M AppSync requests, 10 Nova Reel videos, 1,000 face liveness checks, 100,000 S3 Access Grants requests, 100 managed node hours, 1M input tokens per embedding model, 1,000 QuickSight anomaly metrics, 2 web app units, and one Incident Manager response plan",
    specPath: "examples/prep-b-01.yaml",
    receiptPath: "receipts/prep-b-01.json",
    expectedMonthlyCents: 76579,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice B bundle, examples/prep-b-01.yaml; the ten rows price 4.00, 4.80, 15.00, 3.00, 1.37, 0.10, 0.02, 0.50, 730.00, and 7.00 monthly. Its first link could not be reused: the payload the engine builds now differs from the one posted before the harness fix (967ecd8c2542204b against f1d5e07307e04add), so the receipt comes from a fresh link",
  },
  {
    id: "prep-c-02-backup-size-one-use2",
    service:
      "docDbBackup + neptuneBackup + redshiftBackup + fsxBackup + storageGatewayBackup + auroraBackup + s3Backup + ebsBackup",
    template: "one live default backup template per service (dataSize plus warm retention)",
    region: "us-east-2",
    fixture:
      "100 GB of primary data, 10% annual growth, 5% daily change, hourly/daily/weekly/monthly warm retention of 1 day, 7 days, 4 weeks, and 1 month, plus 30-day continuous retention and 1-month cold retention where the definition has them",
    specPath: "examples/prep-c-02-backup-size-one.yaml",
    receiptPath: "receipts/prep-c-02-backup-size-one.json",
    expectedMonthlyCents: 32287,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice C data-size backup bundle, examples/prep-c-02-backup-size-one.yaml; the eight rows price 78.41 DocumentDB, 78.41 Neptune, 85.87 Redshift, 16.95 FSx, 16.95 Storage Gateway, 3.34 Aurora, 24.83 S3, and 18.11 EBS monthly. Receipted from the link the flake left behind, with origin existing-link, so it cost no new publish",
  },
  {
    id: "prep-c-17-bedrock-deepseek-use2",
    service: "deepseek",
    template: "DeepSeek",
    region: "us-east-2",
    fixture:
      "DeepSeek model page at 10 requests per minute, 8 hours per day, 1,000 input and 500 output tokens per request",
    specPath: "examples/prep-c-17-bedrock-deepseek.yaml",
    receiptPath: "receipts/prep-c-17-bedrock-deepseek.json",
    expectedMonthlyCents: 31536,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice C solo estimate, examples/prep-c-17-bedrock-deepseek.yaml; Geo Cross Region Inference with On Demand standard pricing and two variant-mapping substitutions onto the bedrockfoundationmodels meters",
  },
  {
    id: "prep-c-22-workflow2-use2",
    service: "workflow2",
    template: "abc",
    region: "us-east-2",
    fixture:
      "Workload 2 model page at 10 requests per minute, 8 hours per day, 1,000 input and 500 output tokens per request",
    specPath: "examples/prep-c-22-workflow2.yaml",
    receiptPath: "receipts/prep-c-22-workflow2.json",
    expectedMonthlyCents: 118800,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice C solo estimate, examples/prep-c-22-workflow2.yaml; three variant-mapping substitutions resolve the lite input and output meters",
  },
  {
    id: "w23-amazonBedrock-children-use1-use2",
    service:
      "ai21 + amazon + anthropic + cohere + deepseek + lumaAi + meta + mistral + openAi + qwen",
    template: "one live default template per child",
    region: "us-east-2 (AI21, Cohere, and Mistral in us-east-1)",
    fixture:
      "half 1 of 2 of the Bedrock child proof: 10 requests per minute at 1,000 input and 500 output tokens per child, with 100 requests per batch for Luma AI; the last three children are examples/w23-amazonBedrock-children-2.yaml",
    specPath: "examples/w23-amazonBedrock-children.yaml",
    receiptPath: "receipts/w23-amazonBedrock-children.json",
    expectedMonthlyCents: 330552,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-amazonBedrock-children.yaml; the estimate is split because the live page truncates a top-level estimate at 10 rows, and Luma AI stays 0.00 because its page has no metered request row at these inputs",
  },
  {
    id: "w23-amazonBedrock-children-2-use2",
    service: "stabilityAi + twelveLabs + writer",
    template: "one live default template per child",
    region: "us-east-2",
    fixture:
      "half 2 of 2 of the Bedrock child proof: Stability AI and TwelveLabs at their live defaults and Writer at 10 requests per minute with 1,000 input and 500 output tokens",
    specPath: "examples/w23-amazonBedrock-children-2.yaml",
    receiptPath: "receipts/w23-amazonBedrock-children-2.json",
    expectedMonthlyCents: 108000,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-amazonBedrock-children-2.yaml; carries the three children that do not fit beside the first ten, and Stability AI and TwelveLabs price 0.00 because their pages carry no metered request row at these inputs",
  },
  {
    id: "prep-a-03-slice-a-use2-use1",
    service:
      "amazonManagedGrafana + awsB2BDataInterchange + amazonAugmentedAi + amazonQuantumLedgerDatabaseQldb + amazonSecurityLake + amazonVerifiedPermissions + awsBillingConductor + amazonAppFlow + amazonSimpleWorkflowService + awsIoTEvents",
    template: "one live default template per service",
    region: "us-east-2 (Billing Conductor in us-east-1)",
    fixture:
      "Grafana at live defaults, 20 B2B partnerships with 20 translations and 20 mappings, 20 reviewed images/pages/objects, 20M QLDB reads and writes with 20 GB journal and indexed storage, 20 GB CloudTrail and other-log ingest in Security Lake, 20M single and authorised Verified Permissions requests with 20K policy requests, 10 Billing Conductor accounts, 10 AppFlow flows per day at 10 KB, 20 SWF executions with 20 tasks and 20-day lifetime and retention, and 20 IoT Events devices, messages, and models",
    specPath: "examples/prep-a-03.yaml",
    receiptPath: "receipts/prep-a-03.json",
    expectedMonthlyCents: 339946,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice A bundle, examples/prep-a-03.yaml; the ten rows price 9.00 Grafana, 160.20 B2B Data Interchange, 2.80 A2I, 22.32 QLDB, 21.40 Security Lake, 3,100.80 Verified Permissions, 82.50 Billing Conductor, 0.30 AppFlow, 0.02 SWF, and 0.12 IoT Events monthly",
  },
  {
    id: "prep-b-05-slice-b-use2-use1",
    service:
      "agentCoreObservability + agentCoreIdentity + agentCoreGateway + agentCoreRuntime + agentCoreBrowserTools + agentCoreCodeInterpreter + agentCoreMemory + stabilityAi + novaCanvas + amazonAuroraBackup",
    template: "one live default template per service",
    region: "us-east-2 (Stability AI and Nova Canvas in us-east-1)",
    fixture:
      "AgentCore at 1,000 sessions a month per capability (1M for Memory) with 10 GB of vended logs and spans, 5 tool calls and 100 tokens per tool and per user, 10 tools and 5 search requests per session, 60-second sessions at 1 vCPU and 2 GB with 10% IO wait, Stability AI at 100 requests per batch every 30, 100 Nova Canvas image edits, and 100 GB of Aurora storage with 1-day hourly, 7-day daily, 4-week weekly, and 1-month monthly retention",
    specPath: "examples/prep-b-05.yaml",
    receiptPath: "receipts/prep-b-05.json",
    expectedMonthlyCents: 26717,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice B bundle, examples/prep-b-05.yaml; the ten rows price 8.50 Observability, 6.00 Identity, 0.18 Gateway, 1.66 Runtime, 0.05 Browser Tools, 0.03 Code Interpreter, 0.00 Memory, 240.00 Stability AI, 4.00 Nova Canvas, and 6.75 Aurora backup monthly",
  },
  {
    id: "prep-c-05-iot-messaging-use1-use2",
    service: "awsIoTCoreHttp + awsIoTCoreMqtt + sftp + appSyncEventApi + fifoTopics",
    template: "template_0 + iotAllPricing + awsTransferForSFTP + appSyncEventAPI_calcs + sns_t2",
    region: "us-east-1 (IoT Core) and us-east-2 (SFTP, AppSync Events, FIFO SNS)",
    fixture:
      "100 IoT devices, 1,000 messages, 100 shadow and registry operations, and 10 rules on both IoT Core protocols, one SFTP server with 100 GB up and down plus 10 GB decrypt and 100 connector calls, 1,000 connected AppSync clients with 1,000 backend and 100 client messages a day, and 10M FIFO SNS requests",
    specPath: "examples/prep-c-05-iot-messaging.yaml",
    receiptPath: "receipts/prep-c-05-iot-messaging.json",
    expectedMonthlyCents: 25222,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice C bundle, examples/prep-c-05-iot-messaging.yaml; the five rows price 0.11 IoT Core HTTP, 0.46 IoT Core MQTT, 232.10 Transfer for SFTP, 9.44 AppSync Events, and 10.11 FIFO SNS monthly",
  },
  {
    id: "prep-c-19-bedrock-anthropic-use2",
    service: "anthropic",
    template: "anthropic",
    region: "us-east-2",
    fixture:
      "Anthropic model page at 10 requests per minute, 8 hours per day, 1,000 input and 500 output tokens per request",
    specPath: "examples/prep-c-19-bedrock-anthropic.yaml",
    receiptPath: "receipts/prep-c-19-bedrock-anthropic.json",
    expectedMonthlyCents: 50400,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice C solo estimate, examples/prep-c-19-bedrock-anthropic.yaml; two variant-mapping substitutions resolve the Anthropic input and output meters",
  },
  {
    id: "prep-c-24-workload1-use2",
    service: "workload1",
    template: "abc",
    region: "us-east-2",
    fixture:
      "Workload 1 model page at 10 requests per minute, 8 hours per day, 1,000 input and 500 output tokens per request",
    specPath: "examples/prep-c-24-workload1.yaml",
    receiptPath: "receipts/prep-c-24-workload1.json",
    expectedMonthlyCents: 118800,
    path: "native",
    oracle: "editor",
    notes:
      "P3 slice C solo estimate, examples/prep-c-24-workload1.yaml; three variant-mapping substitutions resolve the lite input and output meters",
  },
  {
    id: "w23-amazonChime-children-use1",
    service: "chimeCostAnalysis + chimeBusinessCallingAnalysis",
    template: "Template1 + Template3",
    region: "us-east-1",
    fixture:
      "100 Chime users spread over the licence-day bands with 1,000 toll-free and 1,000 toll audio minutes, plus 10 business-calling phone numbers with 1,000 inbound and outbound minutes and 1,000 US texts",
    specPath: "examples/w23-amazonChime-children.yaml",
    receiptPath: "receipts/w23-amazonChime-children.json",
    expectedMonthlyCents: 91615,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-amazonChime-children.yaml; the two children price 884.13 and 32.02 monthly as their own rows. The service is deprecated (the live page says so above the estimate) and its parent template has no display name, which is why the parent fixture examples/prep-c-13-amazon-chime-selector.yaml cannot be receipted: live labels that row amazonChimeClassesGroup",
  },
  {
    id: "w23-amazonRekognition-children-use2-use1",
    service:
      "rekognitionImage + rekognitionVideo + rekognitionStreamingVideoEvents + rekognitionCustomLabels + rekognitionFaceLiveness",
    template: "amazonRekognitionCustom + amazonRekognitionVideo + amazonFaceLiveness",
    region: "us-east-2 (streaming video events in us-east-1)",
    fixture:
      "1,000 calls on each image API with 1,000 stored faces, 100 minutes on each video API, streaming video events at live defaults, and custom labels and face liveness at live defaults",
    specPath: "examples/w23-amazonRekognition-children.yaml",
    receiptPath: "receipts/w23-amazonRekognition-children.json",
    expectedMonthlyCents: 81883,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-amazonRekognition-children.yaml; the five children price 12.01 image, 80.00 video, 12.82 streaming events, 714.00 custom labels, and 0.00 face liveness monthly",
  },
  {
    id: "w23-awsElasticDisasterRecovery-children-use2",
    service: "awsDrsRecoveryReplication + awsDrsDrill",
    template: "template1 + template2",
    region: "us-east-2",
    fixture:
      "10 replicated on-premises servers with 20 disks, 5% daily change, 100 GB per server, gp3 at 50% higher performance and 7 days of retention, plus a drill at live defaults",
    specPath: "examples/w23-awsElasticDisasterRecovery-children.yaml",
    receiptPath: "receipts/w23-awsElasticDisasterRecovery-children.json",
    expectedMonthlyCents: 21965,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-awsElasticDisasterRecovery-children.yaml; the two children price 217.65 replication and 2.00 drill monthly",
  },
  {
    id: "w23-awsStepFunctions-children-use2",
    service: "stepFunctionStandard + stepFunctionExpress",
    template: "template_0",
    region: "us-east-2",
    fixture:
      "1,000 Standard executions with 100 state transitions, and 1M Express workflow requests at 500 ms with a 64 MB definition",
    specPath: "examples/w23-awsStepFunctions-children.yaml",
    receiptPath: "receipts/w23-awsStepFunctions-children.json",
    expectedMonthlyCents: 392,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-awsStepFunctions-children.yaml; the two children price 2.40 Standard and 1.52 Express monthly",
  },
  {
    id: "w23-amazonPolly-children-use1-use2",
    service:
      "neuralTextToSpeech + standardTextToSpeechTts + longFormTextToSpeech + generativeTextToSpeech",
    template: "pollyNSST + pollySST + pollySST + pollyGen",
    region: "us-east-2 (Neural, Long-form, and Generative in us-east-1)",
    fixture: "1,000 requests of 100 characters per month on each of the four TTS children",
    specPath: "examples/w23-amazonPolly-children.yaml",
    receiptPath: "receipts/w23-amazonPolly-children.json",
    expectedMonthlyCents: 1500,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-amazonPolly-children.yaml; the four rows price 1.60 Neural, 0.40 Standard, 10.00 Long-form, and 3.00 Generative monthly",
  },
  {
    id: "w23-awsAppSync-children-use2",
    service:
      "appSyncApiCall + appSyncRealTime + appSyncCaching + appsyncDataTransfer + appSyncEventApi",
    template:
      "apiquerydatamodification + apiquerydatamodification + cacheSpeed + awsDatatransfer + appSyncEventAPI_calcs",
    region: "us-east-2",
    fixture:
      "1M API requests, 1,000 real-time clients with 10,000 inbound and outbound messages, caching defaults, 1 TB outbound data transfer, and 1,000 AppSync Events clients with daily message counts",
    specPath: "examples/w23-awsAppSync-children.yaml",
    receiptPath: "receipts/w23-awsAppSync-children.json",
    expectedMonthlyCents: 13858,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-awsAppSync-children.yaml; the rows price 4.00, 0.86, 32.12, 92.16, and 9.44 monthly, and the 1 TB outbound row is why the editor recompute is the oracle",
  },
  {
    id: "w23-awsProfessionalServices-children-use2",
    service:
      "proServeYear1Cost + proServeYear2Cost + proServeYear3Cost + proServeYear4Cost + proServeYear5Cost",
    template:
      "proServeYear1 + proServeYear2 + proServeYear3 + proServeYear4 + proServeYear5",
    region: "us-east-2",
    fixture: "one ProServe unit on each of the five service-year children",
    specPath: "examples/w23-awsProfessionalServices-children.yaml",
    receiptPath: "receipts/w23-awsProfessionalServices-children.json",
    expectedMonthlyCents: 0,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-awsProfessionalServices-children.yaml; each child's subtotal is a Year 1 to Year 5 costType of 16,652.00 and neither the native estimate nor the live editor sums a custom cost type into monthly or upfront, so both sides render 0.00 and the yearly figures are recorded here. This closes the w8 open question with agreement rather than a mismatch",
  },
  {
    id: "w23-locationService-children-use2",
    service:
      "locationServiceMaps + locationServicePlaces + locationServiceRouting + locationServiceTracking + locationServiceGeofencing + locationServiceServiceResources",
    template:
      "MapsService + PlacesService + template_0 + TrackingService + GeofencingService + ServiceResourcesgService",
    region: "us-east-2",
    fixture:
      "1,000 thousand map tiles and Places calls, 10 origins by 100 destinations with 1,000 thousand core route calls and routes, 1,000 thousand tracker positions, 1,000 thousand geofence events, and 1,000 thousand resource requests",
    specPath: "examples/w23-locationService-children.yaml",
    receiptPath: "receipts/w23-locationService-children.json",
    expectedMonthlyCents: 65934000,
    path: "native",
    oracle: "editor",
    notes:
      "W23 selector child proof, examples/w23-locationService-children.yaml; the rows price 575.00 Maps, 4,180.00 Places, 651,260.00 Routes, 1,142.50 Trackers, 2,172.50 Geofences, and 10.00 Service Resources monthly. The Routes total rests on a 650,000.00 RoutingConvert subtotal, and the live editor recompute returns the same 659,340.00, so the thousandPerMonth scaling is the calculator's own behaviour and the earlier scaling suspicion is dropped",
  },
  {
    id: "publish2-prep-a-05-use2",
    service:
      "amazonForecast + amazonNetworkFirewall + awsIamAccessAnalyzer + awsIoTGreengrass + awsShield + amazonLookoutForVision + amazonLex + awsAmplify + amazonWorkdocs + awsSecurityHub",
    template:
      "template_0, AWSnetworkfirewall, iamaccessanalyzer, template, amazonLookoutVision, lex, awsAmplify, workDocs, template_securityhub",
    region: "us-east-2",
    fixture: "10 single-row services in one estimate, Forecast at 0.33 up to Lookout for Vision at 7,803.20",
    specPath: "examples/prep-a-05.yaml",
    receiptPath: "receipts/prep-a-05.json",
    expectedMonthlyCents: 1123407,
    path: "native",
    oracle: "editor",
    notes:
      "Lex and WorkDocs price in us-east-1 only, so those two rows carry that region; fixture is examples/prep-a-05.yaml",
  },
  {
    id: "publish2-prep-b-06-use2",
    service:
      "as2 + ftp + ftps + chimeBusinessCallingAnalysis + chimeVoiceConnectorAnalysis + proxyPhoneSession + amazonCarrierIp + classicLoadBalancer",
    template:
      "awsTransferForAS2, awsTransferForFTP, awsTransferForFTPS, Template3, Template2, Template_proxyPhone, carrierIP, template_0",
    region: "us-east-2",
    fixture:
      "Transfer Family AS2/FTP/FTPS at 100 messages and 100 GB, three Chime analyses, a Carrier IP in a Wavelength zone, and one Classic Load Balancer",
    specPath: "examples/prep-b-06.yaml",
    receiptPath: "receipts/prep-b-06.json",
    expectedMonthlyCents: 142519,
    path: "native",
    oracle: "editor",
    notes:
      "Chime prices in us-east-1 and Carrier IP needs us-east-1-wl1, so those rows carry their own region; column-form and per-region Chime inputs; fixture is examples/prep-b-06.yaml",
  },
  {
    id: "publish2-prep-c-08-rekognition-use2",
    service: "rekognitionVideo + rekognitionImage + rekognitionCustomLabels",
    template: "amazonRekognitionVideo, amazonRekognitionCustom",
    region: "us-east-2",
    fixture:
      "100 minutes on each of the 9 video APIs, 1,000 images on each of the 10 image APIs, and 1 inference unit for 22 hours of custom labels",
    specPath: "examples/prep-c-08-rekognition.yaml",
    receiptPath: "receipts/prep-c-08-rekognition.json",
    expectedMonthlyCents: 80601,
    path: "native",
    oracle: "editor",
    notes:
      "live defaults plus one nonzero value per priced API so no row can hide behind a zero; fixture is examples/prep-c-08-rekognition.yaml",
  },
  {
    id: "publish2-prep-c-14-bedrock-providers-use2",
    service: "ai21 + writer + mistral + cohere",
    template: "ai21, writer, mistral, cohere",
    region: "us-east-2",
    fixture:
      "10 requests per minute at 1,000 input and 500 output tokens on each of the four third-party foundation model cards",
    specPath: "examples/prep-c-14-bedrock-providers.yaml",
    receiptPath: "receipts/prep-c-14-bedrock-providers.json",
    expectedMonthlyCents: 226800,
    path: "native",
    oracle: "editor",
    notes:
      "AI21, Mistral, and Cohere price in us-east-1 only, so those rows carry that region while Writer prices in us-east-2; fixture is examples/prep-c-14-bedrock-providers.yaml",
  },
  {
    id: "publish2-prep-c-20-bedrock-openai-use2",
    service: "openAi",
    template: "OpenAI",
    region: "us-east-2",
    fixture: "10 requests per minute at 1,000 input and 500 output tokens on the one OpenAI model card",
    specPath: "examples/prep-c-20-bedrock-openai.yaml",
    receiptPath: "receipts/prep-c-20-bedrock-openai.json",
    expectedMonthlyCents: 100800,
    path: "native",
    oracle: "editor",
    notes:
      "one estimate for the 339-component OpenAI model page, split off so a single mismatch cannot hide inside a bundle; fixture is examples/prep-c-20-bedrock-openai.yaml",
  },
  {
    id: "publish2-prep-c-26-location-routes-use2",
    service: "locationServiceRouting",
    template: "template_0",
    region: "us-east-2",
    fixture:
      "10 origins and 100 destinations with core, advanced, and premium route calls, 650,000 units on the RoutingConvert row (6,512.60)",
    specPath: "examples/prep-c-26-location-routes.yaml",
    receiptPath: "receipts/prep-c-26-location-routes.json",
    expectedMonthlyCents: 65126000,
    path: "native",
    oracle: "editor",
    notes:
      "split out of the slice C bundle because the RoutingConvert row is a Monthly display row at 650,000 units, so it gets one estimate of its own; fixture is examples/prep-c-26-location-routes.yaml",
  },
  {
    id: "publish2-w23-awsGlue-children-use2",
    service: "9 awsGlue children",
    template: "template_0, glueDataCatalog, glueDataBrew, glueCrawlers, glueOptimization",
    region: "us-east-2",
    fixture:
      "all 9 served Glue children as their own rows, 10 DPUs on the Spark ETL child, 1,000 crawl minutes on the crawler child",
    specPath: "examples/w23-awsGlue-children.yaml",
    receiptPath: "receipts/w23-awsGlue-children.json",
    expectedMonthlyCents: 51421,
    path: "native",
    oracle: "editor",
    notes:
      "w23 selector child proof: every served child of the awsGlue selector carries its own row, so the parent rollup is whole; fixture is examples/w23-awsGlue-children.yaml. Re-minted at 514.21 (link 87dd36339993) because the saved duration-unit fix (main 2f0bdbd) moved DataBrew interactive sessions from 25.00 to live's 1.41: the fixture leaves durationForDataBrewJob at its default 10, and the old payload saved that default as unit hours instead of the min live rehydrates, so 5 nodes x 10 hr x 0.48 was priced where live prices 5 x 0.17 hr x 0.48. Live's editor recompute of the new payload agrees row by row (1.41 on that row, 514.21 total), so the receipt was re-minted, not the engine. Superseded receipt: receipts/superseded/w23-awsGlue-children-superseded-databrew-unit-hours-for-minutes.json (537.80 with 25.00 on that row)",
  },
  {
    id: "publish2-w23-awsSystemsManager-children-use2",
    service: "8 awsSystemsManager children",
    template:
      "smOpsCenter, smAppConfig, paramStoreThrouhputStandard, smOnPremStandard, smDistributor, smAutomation, smJustInTimeNodeAccess, smIncidentManager",
    region: "us-east-2",
    fixture:
      "all 8 served Systems Manager children as their own rows, AppConfig at 1,000 GET requests a minute and Parameter Store at 1,000 API interactions a minute",
    specPath: "examples/w23-awsSystemsManager-children.yaml",
    receiptPath: "receipts/w23-awsSystemsManager-children.json",
    expectedMonthlyCents: 1691941,
    path: "native",
    oracle: "editor",
    notes:
      "w23 selector child proof: every served child of the awsSystemsManager selector carries its own row, so the parent rollup is whole; fixture is examples/w23-awsSystemsManager-children.yaml",
  },
  {
    id: "prep-c-10-snowball-use1",
    service:
      "snowballEdgeStorageOptimizedWithEc2ComputeInstances + snowballEdgeStorageOptimized210TbDataTransferOnly + snowballEdgeComputeOptimizedGpuWithEc2ComputeInstances + snowballEdgeComputeOptimizedWithEc2ComputeInstances",
    template: "template_0 (four children, each with its job-fee column)",
    region: "us-east-1",
    fixture:
      "one estimate carrying all four served Snowball children: 35.72 + 6.27 + 30.72 + 410.32 hundred-dollar device and job-fee units, 53,948.00 upfront",
    specPath: "examples/prep-c-10-snowball.yaml",
    receiptPath: "receipts/prep-c-10-snowball.json",
    expectedMonthlyCents: 0,
    expectedUpfrontCents: 5394800,
    path: "native",
    oracle: "editor",
    notes:
      "re-minted twice: once on the column price rule (main e4e620e), which took the earlier 50,749.00 to 53,948.00, and again on the saved-duration-unit fix (main 2f0bdbd), which changes the payload but not this figure because all four children keep the on-demand or 1-year commit the fixture selects. The composed 3-year job fee (38,325.00) is proved by tests/column-price.test.ts, not by this fixture. Superseded receipts: receipts/superseded/prep-c-10-snowball-superseded-oracle-fail.json (50,749.00) and ...-superseded-duration-unit-stale.json",
  },
  {
    id: "w23-awsSnowball-children-use1",
    service:
      "snowballEdgeComputeOptimizedWithEc2ComputeInstances + snowballEdgeStorageOptimized210TbDataTransferOnly",
    template: "template_0",
    region: "us-east-1",
    fixture:
      "both served Snowball children as their own rows: compute optimized 41,032.00 upfront and 210TB data transfer only 6,272.00 upfront",
    specPath: "examples/w23-awsSnowball-children.yaml",
    receiptPath: "receipts/w23-awsSnowball-children.json",
    expectedMonthlyCents: 0,
    expectedUpfrontCents: 4730400,
    path: "native",
    oracle: "editor",
    notes:
      "re-minted twice: the column price rule (main e4e620e) took the earlier 44,105.00 to 47,304.00, and the saved-duration-unit fix (main 2f0bdbd) changes the payload without moving this figure, because the compute-optimized child keeps its 1-year commit. Superseded receipts: receipts/superseded/w23-awsSnowball-children-superseded-oracle-fail.json (44,105.00) and ...-superseded-duration-unit-stale.json",
  },
  {
    id: "prep-c-13-amazon-chime-selector-use2",
    service: "amazonChimeClassesGroup (the amazonChime selector parent)",
    template: "amazonChimeClassesGroup",
    region: "us-east-2",
    fixture: "Prep C 13 solo estimate for the Chime selector parent: one Chime classes group at 916.15 monthly",
    specPath: "examples/prep-c-13-amazon-chime-selector.yaml",
    receiptPath: "receipts/prep-c-13-amazon-chime-selector.json",
    expectedMonthlyCents: 91615,
    path: "native",
    oracle: "editor",
    notes:
      "proves the row-naming rule (main 2f0bdbd): live labels the row amazonChimeClassesGroup because the catalog entry is inactive and carries no serviceName, and we now post the same. The pre-fix failing receipt is kept at receipts/superseded/prep-c-13-amazon-chime-selector-superseded-row-name-fail.json: 916.15 on both sides, only the label disagreed",
  },
  {
    id: "w23-amazonComprehend-children-part-1-use2",
    service:
      "piiDetection + containsPii + entityRecognition + sentimentAnalysis + targetedSentiment + comprehendCustomClassification + comprehendCustomEntities + keyPhraseExtraction + languageDetection + syntaxAnalysis",
    template: "template_0 + template_targeted",
    region: "us-east-2",
    fixture:
      "part 1 of 2: rows 1-10 of the Comprehend selector children, exactly filling the page 10-row limit (504.96 monthly)",
    specPath: "examples/w23-amazonComprehend-children-part-1.yaml",
    receiptPath: "receipts/w23-amazonComprehend-children-part-1.json",
    expectedMonthlyCents: 50496,
    path: "native",
    oracle: "editor",
    notes:
      "the 12-row parent estimate cannot render because the page keeps 10 rows, so the selector is proved in two halves: this one and receipts/w23-amazonComprehend-children-part-2.json, which together are the parent 575.56. Part 1 also proves the duration-unit fix: the editor recompute prices both custom-label children at 201.65, not the 1.31 the lost unit produced. The parent failing receipt is kept at receipts/superseded/w23-amazonComprehend-children-superseded-page-limit-and-unit-fail.json",
  },
  {
    id: "w23-amazonComprehend-children-part-2-use2",
    service: "comprehendTopicModeling + eventDetectionPerEventType",
    template: "template_0",
    region: "us-east-2",
    fixture:
      "part 2 of 2: rows 11-12 of the Comprehend selector children, Topic Modeling 40.60 and Event Detection 30.00, the two rows the 10-row page cut off (70.60 monthly)",
    specPath: "examples/w23-amazonComprehend-children-part-2.yaml",
    receiptPath: "receipts/w23-amazonComprehend-children-part-2.json",
    expectedMonthlyCents: 7060,
    path: "native",
    oracle: "editor",
    notes:
      "second half of the split; with part 1 the parent 575.56 is whole, and both halves render and editor-recompute with zero mismatches",
  },
  {
    id: "prep-d-01-use2-use1",
    service:
      "amazonElasticContainerRegistry + awsWebApplicationFirewall + awsFaultINjectorSimulator + awsCodeArtifact + amazonCodeGuru + awsConfig + awsKeyManagementService + amazonQBusiness + awsAuditManager + awsCloudMap",
    template: "template_0, awsWaf, CodeArtifact, awsConfig, kms, template, template_auditmanager",
    region: "us-east-2 (amazonQBusiness in us-east-1)",
    fixture: "prep D 01: the ten plainest single-input P2 services, one nonzero configuration each, 574.50 monthly",
    specPath: "examples/prep-d-01.yaml",
    receiptPath: "receipts/prep-d-01.json",
    expectedMonthlyCents: 57450,
    path: "native",
    oracle: "editor",
    notes:
      "slice D bundle 01: single-card services whose whole surface is one or two inputs. Q Business has no us-east-2 meter, so that row is us-east-1; the fixture sets it and the render agrees",
  },
  {
    id: "prep-d-03-use2-use1",
    service:
      "amazonElasticTranscoder + awsCertificateManager + amazonKinesisDataAnalytics + awsDeepRacer + amazonMacie + amazonSageMakerGroundTruth + amazonInspector + awsEntityResolution + amazonHealthlake + awsElementalMediaPackage",
    template:
      "amazonElasticTranscoder, certificateManager, template, template_0, template0, sagemakerGT, Inspectorv2, matchingWorkflows, healthlake, mediaPackage",
    region: "us-east-2 (amazonElasticTranscoder and awsDeepRacer in us-east-1)",
    fixture: "prep D 03: ten mid-size flat forms, one nonzero configuration each, 5,610.69 monthly",
    specPath: "examples/prep-d-03.yaml",
    receiptPath: "receipts/prep-d-03.json",
    expectedMonthlyCents: 561069,
    path: "native",
    oracle: "editor",
    notes:
      "slice D bundle 03: flat single-card forms with ten or more inputs. Elastic Transcoder and DeepRacer have no us-east-2 meter, so those rows are us-east-1 and the fixture sets it",
  },
  {
    id: "prep-d-04-use2",
    service:
      "awsFinSpace + awsFargate + amazonApiGateway + amazonManagedWorkflowsForApacheAirflow + amazonKendra + amazonMQ + awsAppRunner + aWSStorageGateway + amazonPersonalize + amazonFSx",
    template:
      "FinSpace, template, mwaa, amazonKendra, singleInstanceBroker, AppRunner, fileGateway, template_0, singleAZDeployment",
    region: "us-east-2",
    fixture: "prep D 04: ten multi-card forms, one nonzero configuration each, 4,504.24 monthly",
    specPath: "examples/prep-d-04.yaml",
    receiptPath: "receipts/prep-d-04.json",
    expectedMonthlyCents: 450424,
    path: "native",
    oracle: "editor",
    notes:
      "slice D bundle 04: services whose form spans several cards. Personalize keeps its one live-matching absent-meter zero in an us-east-2 row (uniform fallback, substituted:N on that row); every other row is nonzero",
  },
  {
    id: "prep-d-05-use2-use1",
    service:
      "awsCloudTrail + awsLakeFormation + amazonManagedServiceForPrometheus + amazonKinesisFirehose + amazonGuardDuty + migrationHubRefactorSpaces + amazonKinesisVideoStreams + amazonBraket + aWSDataTransfer",
    template:
      "template, prometheusSimple, KinesisDataFirehose, template_0, migrationhub, kinesisVideoStreams, amazonBraket, awsDatatransfer",
    region: "us-east-2 (amazonBraket in us-west-2)",
    fixture: "prep D 05: the heaviest forms plus the data transfer table, nine rows, 2,545.67 monthly",
    specPath: "examples/prep-d-05.yaml",
    receiptPath: "receipts/prep-d-05.json",
    expectedMonthlyCents: 254567,
    path: "native",
    oracle: "editor",
    notes:
      "slice D bundle 05: the two heaviest forms (Braket, Prometheus) and the data transfer table; Braket has no us-east-2 meter, so that row is us-west-2 and the fixture sets it",
  },
  {
    id: "prep-e-01-backup-storage-use2",
    service:
      "amazonDocumentDbBackup + amazonNeptuneBackup + amazonDynamoDbBackup + amazonEbsBackup + amazonRdsBackup + amazonS3Backup + amazonStorageGatewayBackup + amazonVMwareBackup",
    template:
      "DocumentDBBackup, NeptuneBackup, DynamoDBBackup, EBSBackup, RDSBackup, S3Backup, StorageGatewayBackup, VMwareBackup",
    region: "us-east-2",
    fixture: "prep E 01: the eight backup children of awsBackup, one nonzero data size each, 468.77 monthly",
    specPath: "examples/prep-e-01-backup-storage.yaml",
    receiptPath: "receipts/prep-e-01-backup-storage.json",
    expectedMonthlyCents: 46877,
    path: "native",
    oracle: "editor",
    notes:
      "slice E bundle 01: the backup storage children as their own rows so each child's data-size and retention reading is visible; all eight are nonzero and the render agrees row by row",
  },
  {
    id: "prep-e-02-s3-storage-classes-use2",
    service:
      "amazonS3Glacier + amazonS3GlacierDeepArhive + amazonS3IntelligentTiering + amazonS3StandardInfrequentAccess + s3GlacierInstantRetrieval + s3OneZoneInfrequentAccess + s3Tables + s3Annotations + s3Vector + amazonS3StorageManagement",
    template: "one live default template per S3 child",
    region: "us-east-2",
    fixture:
      "prep E 02: the ten S3 storage and management children, one nonzero storage size each, 22.62 monthly plus 1.18 upfront from s3Vector",
    specPath: "examples/prep-e-02-s3-storage-classes.yaml",
    receiptPath: "receipts/prep-e-02-s3-storage-classes.json",
    expectedMonthlyCents: 2262,
    expectedUpfrontCents: 118,
    path: "native",
    oracle: "editor",
    notes:
      "slice E bundle 02: every S3 storage class child as its own row; the one upfront charge is s3Vector's 1.18, and the ledger records it because an upfront amount that no column shows is otherwise invisible in the monthly figure",
  },
  {
    id: "prep-e-03-ai-and-dev-tools-use2-use1",
    service:
      "brandRallyLite + brandRallyExpress + novaMicro + novaPro + multimodalEmbeddings + imageGenerator + sagemakerGeospatialCapabilities + awsCodeCommit + awsBudgets + awsDeviceFarm",
    template:
      "template_bedrock (six Bedrock model cards) + template_0 (Geospatial, CodeCommit, Budgets, DeviceFarm)",
    region: "us-east-2 (Chime and Bedrock image models in us-east-1, Geospatial and DeviceFarm in us-west-2)",
    fixture:
      "prep E 03: six Bedrock model cards plus four dev tools, one nonzero configuration each, 2,209.05 monthly",
    specPath: "examples/prep-e-03-ai-and-dev-tools.yaml",
    receiptPath: "receipts/prep-e-03-ai-and-dev-tools.json",
    expectedMonthlyCents: 220905,
    path: "native",
    oracle: "editor",
    notes:
      "slice E bundle 03: four services have no us-east-2 meter, so those rows carry us-east-1 or us-west-2 exactly as the fixture sets them; the render and the editor recompute both agree on every row",
  },
  {
    id: "prep-e-04-comms-and-live-zeros-use2-use1",
    service:
      "chimeSdk + amazonChimeTCO + amazonIVS + amazonFSxLustreBackup + amazonFSxNetAppOntapBackup + amazonFSxOpenZfsBackup + amazonFSxWindowsBackup + amazonTechnic",
    template:
      "Template4, template_0, lowLatencyStreaming, FSxLustreBackup, FSxNetAppONTAPBackup, FSxWindowsBackup, Technic",
    region: "us-east-2 (Chime SDK, Chime TCO and AWS MDC Rack in us-east-1)",
    fixture:
      "prep E 04: comms services plus the four FSx backup rows, which are live zeros, and one MDC rack; 99,042.46 monthly",
    specPath: "examples/prep-e-04-comms-and-live-zeros.yaml",
    receiptPath: "receipts/prep-e-04-comms-and-live-zeros.json",
    expectedMonthlyCents: 9904246,
    path: "native",
    oracle: "editor",
    notes:
      "slice E bundle 04: the four FSx backup rows render 0.00 on the read-only page and after Update estimate, with no substitution entry of their own, so the zero is live's own figure and the editor oracle is what proves it. The five absent-meter substitutions the bundle records belong to amazonTechnic's five rack price meters, not to the FSx rows",
  },
  {
    id: "prep-f-01-cloudfront-use2",
    service: "amazonCloudFront (Flat Rate plan cards) + amazonCloudFront (CDN usage)",
    template: "productPackd1 + CDN",
    region: "us-east-2",
    fixture:
      "prep F 01: nine Flat Rate plan cards at 25,630.00 plus the ten-geo CDN usage card at 1,260.02, 26,890.02 monthly",
    specPath: "examples/prep-f-01-cloudfront.yaml",
    receiptPath: "receipts/prep-f-01-cloudfront.json",
    expectedMonthlyCents: 2689002,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 01: the preparer ranked this the most likely failure, because the live Flat Rate template prices its nine plan cards from maths constants and the ten CDN geo cards share identical labels. Both rows render and the editor recompute agrees on 25,630.00 and 1,260.02, so the shared labels do not hide a region fallback here",
  },
  {
    id: "prep-f-02-efs-use2",
    service: "amazonEFS (regional and One Zone storage/throughput)",
    template: "elasticFileSystem + elasticFileSystemOneZone",
    region: "us-east-2",
    fixture: "prep F 02: four EFS rows, standard and One Zone storage plus throughput modes, 1,504.06 monthly",
    specPath: "examples/prep-f-02-efs.yaml",
    receiptPath: "receipts/prep-f-02-efs.json",
    expectedMonthlyCents: 150406,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 02: the preparer expected this one not to move, and it does not; EFS archive storage is hidden by the definition in us-east-2, so that surface stays unproven by design",
  },
  {
    id: "prep-f-03-fsx-ontap-use2",
    service: "amazonFSxForNetAppOntap",
    template: "singleAZDeployment_2N",
    region: "us-east-2",
    fixture:
      "prep F 03: four FSx ONTAP single-AZ rows over storage capacity and throughput capacity, 2,670.72 monthly",
    specPath: "examples/prep-f-03-fsx-ontap.yaml",
    receiptPath: "receipts/prep-f-03-fsx-ontap.json",
    expectedMonthlyCents: 267072,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 03: four single-AZ ONTAP cards so each storage and throughput capacity reading shows as its own row",
  },
  {
    id: "prep-f-04-fsx-openzfs-use2",
    service: "amazonFSxForOpenZfs",
    template: "SingleAZ2 + SSD Storage + Multi-AZ + Multi-AZ_IntelligentTiering",
    region: "us-east-2",
    fixture:
      "prep F 04: four OpenZFS cards, single-AZ, SSD storage, multi-AZ and multi-AZ intelligent tiering, 1,024.06 monthly",
    specPath: "examples/prep-f-04-fsx-openzfs.yaml",
    receiptPath: "receipts/prep-f-04-fsx-openzfs.json",
    expectedMonthlyCents: 102406,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 04: four OpenZFS deployment shapes so storage capacity and throughput capacity pricing are separated per shape",
  },
  {
    id: "prep-f-05-kinesis-use2",
    service: "amazonKinesisDataStreams (On-Demand, On-Demand Advantage, provisioned)",
    template:
      "amazonKinesisDataStreamsOnDemand + amazonKinesisDataStreamsOnDemandAdvantage + amazonKinesisDataStreams",
    region: "us-east-2",
    fixture:
      "prep F 05: three Kinesis Data Streams modes, the Advantage row at 215,580.96 driven by the definition 64,161 GB/month 25 MB/s ingest minimum and seven-day retention; 222,005.41 monthly",
    specPath: "examples/prep-f-05-kinesis.yaml",
    receiptPath: "receipts/prep-f-05-kinesis.json",
    expectedMonthlyCents: 22200541,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 05: the preparer flagged the Advantage figure as worth checking rather than assuming; the read-only page and the editor recompute both return 215,580.96 on that row, so the number is live's own and not a maths artefact of ours",
  },
  {
    id: "prep-f-06-route53-use2",
    service: "amazonRoute53",
    template: "Route53",
    region: "us-east-2",
    fixture: "prep F 06: one Route 53 row over hosted zones, queries and health checks, 871.11 monthly",
    specPath: "examples/prep-f-06-route53.yaml",
    receiptPath: "receipts/prep-f-06-route53.json",
    expectedMonthlyCents: 87111,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 06: the preparer expected this one not to move, and it does not",
  },
  {
    id: "prep-f-08-s3-part-1-storage-classes-use2",
    service:
      "amazonS3Standard + amazonS3IntelligentTiering + amazonS3StandardInfrequentAccess + s3OneZoneInfrequentAccess + amazonS3Glacier + amazonS3GlacierDeepArhive + s3GlacierInstantRetrieval + s3ExpressOneZone",
    template:
      "s3Standard, s3IntelligentTiering, s3StandardInfrequentAccess, s3OneZoneInfrequentAccess, S3Glacier, s3GlacierDeepArhive, s3GlacierInstantRetrieval, s3expressonezone",
    region: "us-east-2",
    fixture:
      "prep F 08: the eight S3 storage-class children, one nonzero storage size each, 120.54 monthly plus 0.82 upfront",
    specPath: "examples/prep-f-08-s3-part-1-storage-classes.yaml",
    receiptPath: "receipts/prep-f-08-s3-part-1-storage-classes.json",
    expectedMonthlyCents: 12054,
    expectedUpfrontCents: 82,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 08: three rows (S3 Intelligent Tiering, Standard-IA, One Zone-IA) carry an absent-meter substitution for the shared lifecycle-transition meter, exactly as the preparer predicted, and both the render and the editor recompute accept the zero those subs produce",
  },
  {
    id: "prep-f-09-s3-part-2-features-use2",
    service:
      "amazonS3StorageManagement + s3Annotations + s3Vector + s3ObjectLambda + awsS3DataTransfer + s3AccessGrants + s3Files + s3Tables",
    template:
      "s3StorageManagementFeatures, template_0 (Annotations, Vector, Object Lambda, Access Grants), awsS3DataTransfer, s3files, s3Tables",
    region: "us-east-2",
    fixture: "prep F 09: the eight S3 feature children, 125.43 monthly plus 1.38 upfront from s3Vector",
    specPath: "examples/prep-f-09-s3-part-2-features.yaml",
    receiptPath: "receipts/prep-f-09-s3-part-2-features.json",
    expectedMonthlyCents: 12543,
    expectedUpfrontCents: 138,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 09: the S3 feature surface split from the storage classes so a feature-meter mismatch cannot hide under a storage row; s3Vector carries the 1.38 upfront charge",
  },
  {
    id: "prep-f-10-textract-use2",
    service: "amazonTextract",
    template: "amazonTextract",
    region: "us-east-2",
    fixture: "prep F 10: one Textract row over document API volumes, 181.50 monthly",
    specPath: "examples/prep-f-10-textract.yaml",
    receiptPath: "receipts/prep-f-10-textract.json",
    expectedMonthlyCents: 18150,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 10: the Textract document APIs in one row, 181.50 on the page and after Update estimate",
  },
  {
    id: "stale-zero-amazon-s3-use2",
    service:
      "amazonS3 (stale duplicate of amazonSimpleStorageServiceGroup, published as a zero)",
    template: "template_0",
    region: "us-east-2",
    fixture:
      "one stale catalog entry whose only price card live hides; 0.00 monthly and 0.00 upfront",
    specPath: "examples/stale-zero-amazon-s3.yaml",
    receiptPath: "receipts/stale-zero-amazon-s3.json",
    expectedMonthlyCents: 0,
    path: "native",
    oracle: "editor",
    notes:
      "proof of a zero, not support for the service: amazonS3 is isActive=false, live sells S3 through amazonSimpleStorageServiceGroup, and this duplicate's tier meters (\"General Purpose Standard 0/51200/512000\") are not in the s3 map, so live hides its only card. The saved estimate rehydrates a single row worth 0.00 - live's figure, matched by the editor recompute - which proves we do not invent a charge for the dead definition. The addService route answers \"Sorry, something went wrong\" for this code and no user can configure it (analysis/FINDINGS.md section 25)",
  },
  {
    id: "prep-f-07-ses-use2",
    service: "amazonSimpleEmailService",
    template: "one live default template per SES feature card",
    region: "us-east-2",
    fixture:
      "prep F 07: five SES rows over Mail Manager, EC2 sending, email-client sending, validation and Vade/Trend/Abusix/Spamhaus add-ons, 4,912.11 monthly",
    specPath: "examples/prep-f-07-ses.yaml",
    receiptPath: "receipts/prep-f-07-ses.json",
    expectedMonthlyCents: 491211,
    path: "native",
    oracle: "editor",
    notes:
      "slice F bundle 07, re-read on its original link rather than republished: live stores configSummary HTML-encoded (so the stored row says Gigabytes Inserted &amp; Indexed while its own editor prints the raw ampersand), and the live-text decoding fix compares that text on the live side only, so the receipt now passes with the money unchanged at 4,912.11",
  },
  {
    id: "advisory-zero-amazon-devops-guru-use1",
    service: "amazonDevOpsGuru (advisory-only page)",
    template: "amazonDevOpsGuru",
    region: "us-east-1",
    fixture:
      "one information-only card with no inputs and no maths; 0.00 monthly and 0.00 upfront",
    specPath: "examples/advisory-zero-amazon-devops-guru.yaml",
    receiptPath: "receipts/advisory-zero-amazon-devops-guru.json",
    expectedMonthlyCents: 0,
    path: "native",
    oracle: "editor",
    notes:
      "proof that live does not charge for an advisory page, not that the service has a chargeable surface: amazonDevOpsGuru has only a single info alert (\"DevOps Guru pricing estimates\") with no inputs, no maths, and no price mapping, so the page can only total 0.00. The saved estimate rehydrates one row at 0.00 - live's figure, matched by the editor recompute - and the alert sends the reader to the DevOps Guru console Cost estimator, so any chargeable surface lives outside the calculator (analysis/FINDINGS.md section 29)",
  },
  {
    id: "advisory-zero-aws-outposts-use1",
    service: "awsOutposts (advisory-only page)",
    template: "awsOutpostsTemplate",
    region: "us-east-1",
    fixture:
      "one information-only card with no inputs and no maths; 0.00 monthly and 0.00 upfront",
    specPath: "examples/advisory-zero-aws-outposts.yaml",
    receiptPath: "receipts/advisory-zero-aws-outposts.json",
    expectedMonthlyCents: 0,
    path: "native",
    oracle: "editor",
    notes:
      "proof that live does not charge for an advisory page, not that the service has a chargeable surface: awsOutposts has only a single info alert (\"Outposts pricing estimates\") with no inputs, no maths, and no price mapping, so the page can only total 0.00. The saved estimate rehydrates one row at 0.00 - live's figure, matched by the editor recompute - and Outposts is quoted from a pre-configured or custom configuration rather than this form (analysis/FINDINGS.md section 29)",
  },
  {
    id: "advisory-zero-aws-snowmobile-usgw1",
    service: "awsSnowmobile (advisory-only page)",
    template: "smOnPremStandard",
    region: "us-gov-west-1",
    fixture:
      "one information-only card with no inputs and no maths; 0.00 monthly and 0.00 upfront",
    specPath: "examples/advisory-zero-aws-snowmobile.yaml",
    receiptPath: "receipts/advisory-zero-aws-snowmobile.json",
    expectedMonthlyCents: 0,
    path: "native",
    oracle: "editor",
    notes:
      "proof that live does not charge for an advisory page, not that the service has a chargeable surface: awsSnowmobile has only a single info alert (\"Snowmobile pricing estimates\") with no inputs, no maths, and no price mapping, so the page can only total 0.00. The saved estimate rehydrates one row at 0.00 - live's figure, matched by the editor recompute - and Snowmobile is capacity priced through an AWS account manager. The fixture uses us-gov-west-1 because it is the only region the definition declares; the first publish failed only because our expectation used the price-map name \"AWS GovCloud (US)\" while the page renders the location label \"AWS GovCloud (US-West)\", which is now fixed (analysis/FINDINGS.md section 29)",
  },
  {
    id: "advisory-zero-modular-data-center-use1",
    service: "modularDataCenter (advisory-only page)",
    template: "awsMDCTemplate",
    region: "us-east-1",
    fixture:
      "one information-only card with no inputs and no maths; 0.00 monthly and 0.00 upfront",
    specPath: "examples/advisory-zero-modular-data-center.yaml",
    receiptPath: "receipts/advisory-zero-modular-data-center.json",
    expectedMonthlyCents: 0,
    path: "native",
    oracle: "editor",
    notes:
      "proof that live does not charge for an advisory page, not that the service has a chargeable surface: modularDataCenter has only a single headerless info alert with no inputs, no maths, and no price mapping, so the page can only total 0.00. The saved estimate rehydrates one row at 0.00 - live's figure, matched by the editor recompute - and MDC is quoted from the AWS MDC Management Console in GovCloud rather than this form (analysis/FINDINGS.md section 29)",
  },
  {
    id: "prep-d-02-use2-use1",
    service:
      "amazonLookoutForEquipment + awsIoTThingsGraph + awsWickr + awsDataPipeline + awsIoTDeviceManagement + amazonFraudDetector + awsIoTAnalytics + amazonPinpoint + awsIoTDeviceDefender + amazonHealthImaging",
    template:
      "lookoutequip, awsIoTThingsGraph, Simple, template_0, IotDeviceManagementSimple, Frauddetector, template_0, pinpoint, deviceDefenderTemplate, amazonMedicalImaging",
    region:
      "us-east-2 (Lookout for Equipment, IoT Things Graph, Wickr, Data Pipeline and HealthImaging in us-east-1)",
    fixture: "prep D 02: ten low-component P2 services that need a region or a table, 923.12 monthly",
    specPath: "examples/prep-d-02.yaml",
    receiptPath: "receipts/prep-d-02.json",
    expectedMonthlyCents: 92312,
    path: "native",
    oracle: "editor",
    notes:
      "The editor banner reads 923.11 against our 923.12: the page adds each price subtotal already rounded to cents into its banner (AWS IoT Analytics is 23.002412 + 0.634764, so the banner adds 23.00 + 0.63), while its rows and its own estimate total round each service once, so one cent is the whole difference. src/verify.ts allows exactly that cent, only when every row matches, the page's own estimate total matches our 923.12, the annual follows the page's banner, the upfront matches exactly and no support plan is attached; the receipt records the allowance with both figures. Five services have no us-east-2 meter and keep the us-east-1 the fixture sets, and amazonPinpoint keeps its one live-matching absent-meter zero (substituted:1)",
  },
  {
    id: "p0-s3-standard-use2",
    service: "amazonSimpleStorageServiceGroup",
    template: "simpleStorageServiceClassesGroup",
    region: "us-east-2",
    fixture: "100 GB of S3 Standard storage per month",
    specPath: "examples/s3-standard.yaml",
    receiptPath: "receipts/p0-s3-standard.json",
    expectedMonthlyCents: 230,
    path: "native",
    oracle: "none",
    notes:
      "the P0 vertical-slice link: 100 GB of Standard storage renders 2.30 and the receipt records no oracle, so it is render evidence only. Kept as its own row because the audit found it undeclared; p1-s3-standard is the later link that carries the probe oracle",
  },
  {
    id: "p1-lambda-oracle-use2",
    service: "aWSLambda",
    template: "lambdaWithFreeTier",
    region: "us-east-2",
    fixture: "10M requests at 512 MB with the free tier, published under the name axi-e2e Lambda oracle",
    specPath: "examples/lambda.yaml",
    receiptPath: "receipts/p1-lambda-oracle.json",
    expectedMonthlyCents: 1180,
    path: "native",
    oracle: "probe",
    notes:
      "the independent second link for the lambda fixture, published to probe the same estimate: it renders 11.80 and its own probe oracle agrees, so the figure is proved twice from two separately published links rather than once",
  },
  {
    id: "w27-snowball-rehydration-use1",
    service: "snowballEdgeStorageOptimized210TbDataTransferOnly",
    template: "template_0",
    region: "us-east-1",
    fixture:
      "One 210TB Storage Optimized device for 20 days, no over-100TB device, 100 TB exported, so every saved value differs from a definition default (15 days, one over-100TB device) and the editor recompute has to use the saved ones",
    specPath: "examples/w27-snowball-rehydration.yaml",
    receiptPath: "receipts/w27-snowball-rehydration.json",
    expectedMonthlyCents: 0,
    expectedUpfrontCents: 612200,
    path: "native",
    oracle: "editor",
    notes:
      "the rehydration probe: the old placeholder price with the saved values would read 4,323, the fixed column price with the saved values reads 6,122, and the same price with the definition defaults reads 6,272, so the editor agreeing on 6,122 is what proves the payload carries the saved values rather than falling back to the defaults",
  },
  {
    id: "w46-windows-workloads-shared-use2",
    service: "windowsWorkloads (shared tenancy)",
    template: "sharedTenancy",
    region: "us-east-2",
    fixture:
      "the shared reference configuration live itself saved: Windows Server LI, SQL Server Standard BYOL, 4 vCPU, 16 GiB, one 1,000 GiB gp3 volume, quantity 1, Standard 1yr No Upfront",
    specPath: "analysis/fixtures/windows-workloads-live-shared.yaml",
    receiptPath: "receipts/w46-windows-workloads-shared.json",
    expectedMonthlyCents: 30008,
    path: "native",
    oracle: "editor",
    notes:
      "windowsWorkloads rehydration: live's own saved payload for 7512ec0c... is the save-format reference (receipts/probes/w42-windows-save-format.json), and the editor recomputes 300.08 with row status '-' and state total 300.08. Before the format match the editor echoed the posted cost and marked the row Read-only Info",
  },
  {
    id: "w46-windows-workloads-dedicated-use2",
    service: "windowsWorkloads (dedicated hosts)",
    template: "sharedTenancy",
    region: "us-east-2",
    fixture:
      "the dedicated reference configuration live itself saved: Windows Server BYOL (before), SQL Server licence included, the probe's 2vCPU/4GB and 192vCPU/768GB upload, Standard 1yr No Upfront",
    specPath: "analysis/fixtures/windows-workloads-live-dedicated.yaml",
    receiptPath: "receipts/w46-windows-workloads-dedicated.json",
    expectedMonthlyCents: 615390,
    path: "native",
    oracle: "editor",
    notes:
      "the dedicated-host surface: live's saved payload for 8681331f... is the save-format reference, and the editor recomputes 6,153.90 with row status '-', state total 6,153.90 and a banner equal to its own rows. The host layout is rehydrated from dhRecommendationWorkflow, so the WSPCDedicatedHost job does not run on the re-read; the upload text carries no trailing newline because live re-parses it on load",
  },
];

/**
 * Service codes compare case-insensitively.
 *
 * The live manifest does not spell a code the same way twice: the WorkSpaces
 * menu is `amazonWorkSpaces`, its Personal child and the receipt that proves
 * it are `amazonWorkspaces`. The catalog keeps the live spelling of both, so
 * neither may be renamed; the match is what normalises.
 */
export function normalizeServiceCode(code: string): string {
  return code.trim().toLowerCase();
}

/** A set of service codes that adds and matches case-insensitively. */
export class ServiceCodeSet {
  readonly #codes = new Map<string, string>();

  add(code: string): void {
    const trimmed = code.trim();
    const key = normalizeServiceCode(trimmed);
    if (key === "" || this.#codes.has(key)) return;
    this.#codes.set(key, trimmed);
  }

  has(code: string): boolean {
    return this.#codes.has(normalizeServiceCode(code));
  }

  get size(): number {
    return this.#codes.size;
  }

  /** The spellings the evidence used, in first-seen order. */
  values(): string[] {
    return [...this.#codes.values()];
  }
}

/** One parsed receipt file, keyed by its repository-relative path. */
export interface ReceiptFile {
  path: string;
  parsed: unknown;
}

/** Which kind of evidence each receipt file is, by the service codes it names. */
export interface ReceiptSets {
  /** Rendered receipts: the ledger's own evidence. */
  ledger: ServiceCodeSet;
  /** Stored simulations: a number, but not a rendered page. */
  simulation: ServiceCodeSet;
  /** P0 conformance batches. */
  conformance: ServiceCodeSet;
}

/** The receipt files the ledger declares as its own evidence. */
export function declaredReceiptPaths(entries: readonly LedgerEntry[] = LEDGER): Set<string> {
  return new Set(entries.map((entry) => entry.receiptPath.replace(/^\.\//, "")));
}

/** Every service code a receipt names, wherever it appears in the document. */
export function receiptServiceCodes(parsed: unknown, target: ServiceCodeSet = new ServiceCodeSet()): ServiceCodeSet {
  if (Array.isArray(parsed)) {
    for (const item of parsed) receiptServiceCodes(item, target);
    return target;
  }
  const record = asRecord(parsed);
  if (!record) return target;
  const serviceCode = record["serviceCode"];
  if (typeof serviceCode === "string") target.add(serviceCode);
  // Simulation receipts list `code` plus a cost or group on each service.
  if (
    typeof record["code"] === "string" &&
    (record["monthly"] !== undefined || record["group"] !== undefined)
  ) {
    target.add(record["code"]);
  }
  for (const item of Object.values(record)) receiptServiceCodes(item, target);
  return target;
}

/**
 * A receipt is proof only when it passed the publisher's own ledger rule.
 *
 * `finalizePublicationReceipt` writes `verdict: "pass"` only when the rendered
 * page matched AND, when an oracle was taken, the live recomputation agreed.
 * `src/verify.ts` refuses to call anything else a pass, so this classifier must
 * not accept what the publisher refuses to write. A missing verdict is not an
 * assertion of one, which is also why an oracle object without a verdict does
 * not count: absence is not agreement either.
 *
 * The defect this closes: a `verdict: "fail"` file still sat in `receipts/`,
 * the filename fallback classified it as ledger evidence, and every service it
 * named read `ledger_receipt=yes` in the tracker - a documented defect
 * inflating coverage.
 */
function receiptIsProof(parsed: unknown): boolean {
  const record = asRecord(parsed);
  if (!record || record["verdict"] !== "pass") return false;
  const oracle = asRecord(record["oracle"]);
  return oracle === undefined || oracle["verdict"] === "pass";
}

/**
 * Classify parsed receipt files into the tracker's three evidence sets.
 *
 * The ledger's `receiptPath` is the authority: a file the ledger declares is
 * ledger evidence, so the tracker cannot report `ledger_receipt=no` for a
 * service whose receipt the ledger already points at. This is why the P0
 * conformance batches count: `p0-eks-ebs-conformance-use2`, `p0-vpc-*` name
 * `receipts/conformance-p0-*.json` as their receipt. A declared conformance
 * batch is still recorded as conformance evidence too, because that is what it
 * is.
 *
 * The filename is only a fallback, for files the ledger does not declare:
 * `conformance-*` is a conformance batch, `sim-*` is a stored simulation, and
 * anything else is a rendered receipt. None of those paths can prove anything
 * unless the receipt itself passed.
 */
export function classifyReceipts(
  files: readonly ReceiptFile[],
  entries: readonly LedgerEntry[] = LEDGER
): ReceiptSets {
  const sets: ReceiptSets = {
    ledger: new ServiceCodeSet(),
    simulation: new ServiceCodeSet(),
    conformance: new ServiceCodeSet(),
  };
  const declared = declaredReceiptPaths(entries);
  for (const file of files) {
    const path = file.path.replace(/^\.\//, "");
    const name = path.split("/").pop() ?? path;
    if (!name.endsWith(".json") || name.endsWith("-estimate.json")) continue;
    // Research probes document a live behaviour; they are not render receipts
    // and must not mark services as verified.
    if (asRecord(file.parsed)?.["kind"] === "research-probe") continue;
    // A superseded receipt is a record of what used to be true, kept for the
    // history. It is not evidence about the current engine, whatever its old
    // verdict says - a merged landing once let a superseded pass mark a service
    // proved because the file was renamed rather than deleted. The folder is the
    // rule, not the suffix, so a future naming choice cannot reopen it.
    if (path.startsWith("receipts/superseded/")) continue;
    // A stored simulation asserts a number, not a rendered page, and carries no
    // verdict to check. Everything else has to pass before it can prove
    // anything; a failing receipt is evidence of a defect, never of coverage.
    if (!name.startsWith("sim-") && !receiptIsProof(file.parsed)) continue;
    if (declared.has(path)) receiptServiceCodes(file.parsed, sets.ledger);
    if (name.startsWith("conformance-")) receiptServiceCodes(file.parsed, sets.conformance);
    else if (name.startsWith("sim-")) receiptServiceCodes(file.parsed, sets.simulation);
    else receiptServiceCodes(file.parsed, sets.ledger);
  }
  return sets;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export interface LedgerReceiptView {
  verdict?: string;
  url?: string;
  oracle?: { verdict?: string; url?: string };
  native?: { monthly?: number };
  rendered?: { monthly?: string; annual?: string };
  expires?: string;
}

export function formatCoverage(
  entries: LedgerEntry[],
  receipts: Map<string, LedgerReceiptView | undefined>
): string {
  const lines: string[] = [];
  lines.push("# Coverage ledger");
  lines.push("");
  lines.push(
    "One row per service, template, region, and fixture. `pass` means the public page was opened and"
  );
  lines.push(
    "the rendered DOM matched the native result. The `Oracle` column records the live"
  );
  lines.push(
    "recomputation: a recompute probe (source not the calculator) or, for rows the read-only probe"
  );
  lines.push("drops, the editor recomputation behind `Update estimate` (`oracle: editor`).");
  lines.push("");
  lines.push("| Service | Template | Region | Fixture | Path | Native | Rendered | Oracle | Status | Link |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const entry of entries) {
    const receipt = receipts.get(entry.id);
    const native = (entry.expectedMonthlyCents / 100).toFixed(2);
    const rendered = receipt?.rendered?.monthly ?? "-";
    const oracle = receipt?.oracle?.verdict ?? "none";
    const status =
      receipt?.verdict === "pass" && (entry.oracle === "none" || receipt?.oracle?.verdict === "pass")
        ? "pass"
        : receipt
          ? "fail"
          : "pending";
    const link = receipt?.url ?? "-";
    lines.push(
      `| ${entry.service} | ${entry.template} | ${entry.region} | ${entry.fixture} | ${entry.path} | ${native} | ${rendered} | ${oracle} | ${status} | ${link} |`
    );
  }
  lines.push("");
  lines.push("## Evidence");
  lines.push("");
  lines.push("- Receipts: `receipts/` (native result, stored JSON comparison, rendered DOM, probe).");
  lines.push("- Screenshots: `receipts/screenshots/<row id>.png` captured from each public link.");
  lines.push("");
  lines.push("## Notes");
  lines.push("");
  for (const entry of entries) {
    if (entry.notes) lines.push(`- ${entry.id}: ${entry.notes}`);
  }
  lines.push("");
  lines.push(
    "Regenerate with `npm run ledger`. Receipts are in `receipts/`; each one stores the native result,"
  );
  lines.push("the stored result, the rendered DOM snapshot, the recompute probe, and the verdict.");
  lines.push("");
  return lines.join("\n");
}

/**
 * Whether the current build still produces what a receipt proved.
 *
 * A pass is a statement about one payload. The payload lives on a public link,
 * and the engine keeps moving: a price data refresh, a unit fix, a renamed
 * fixture. When the build no longer reproduces the receipt, the row still says
 * `pass` while nothing can re-read it, which is the one state a ledger must not
 * be quiet about. `reverifyState` answers the question the tracker publishes as
 * its `reverify` column, and the receipt queue reads that column.
 *
 * Two sources, in this order:
 *
 * 1. `payloadVersion` and `payloadHash`. A receipt that records the current
 *    `PRICED_CONFIGURATION_VERSION` was compared with `pricedConfiguration`, the
 *    same projection `publish --reuse` applies, so the answer is exact.
 * 2. A receipt minted before that version has no comparable hash. Its `native`
 *    block still records the money it proved - the estimate total and each
 *    service's code, template, region, cost and config summary - so those are
 *    compared instead. This cannot see a quantity that leaves the price alone,
 *    which is why the hash answers wherever it exists and why new receipts
 *    always record it.
 */
export interface ReverifyReceiptView {
  verdict?: string;
  oracle?: { verdict?: string };
  payloadHash?: string;
  payloadVersion?: number;
  native?: {
    monthly?: number;
    upfront?: number;
    services?: Array<{
      code?: string;
      template?: string;
      region?: string;
      monthly?: number;
      upfront?: number;
      summary?: string;
    }>;
  };
}

/** The priced facts a fresh build produces, in the receipt's `native` shape. */
export interface ReverifyBuild {
  payloadHash: string;
  monthly: number;
  upfront: number;
  services: Array<{
    code: string;
    template: string;
    region: string;
    monthly: number;
    upfront: number;
    summary: string;
  }>;
}

/**
 * - `yes`: today's build still produces what the receipt proved;
 * - `stale`: it does not, so the receipt can no longer be re-read;
 * - `unchecked`: the fixture did not build here (or the receipt records nothing
 *   to compare), which is not evidence either way;
 * - `unmapped`: the row is proved by a receipt no ledger entry declares, so
 *   there is no fixture to rebuild even in principle;
 * - `none`: no receipt at all.
 */
export type ReverifyState = "yes" | "stale" | "unchecked" | "unmapped" | "none";

/** A comparable digest of priced facts: cents, and no key order to depend on. */
function factsKey(facts: {
  monthly?: number;
  upfront?: number;
  services?: Array<{
    code?: string;
    template?: string;
    region?: string;
    monthly?: number;
    upfront?: number;
    summary?: string;
  }>;
}): string {
  const cents = (value: number | undefined): number => Math.round((value ?? 0) * 100);
  const services = (facts.services ?? [])
    .map((service) =>
      [
        service.code ?? "",
        service.template ?? "",
        service.region ?? "",
        cents(service.monthly),
        cents(service.upfront),
        service.summary ?? "",
      ].join("|")
    )
    .sort();
  return [cents(facts.monthly), cents(facts.upfront), ...services].join("\n");
}

export function reverifyState(
  receipt: ReverifyReceiptView | undefined,
  build: ReverifyBuild | undefined
): ReverifyState {
  if (!receipt) return "none";
  if (!build) return "unchecked";
  if (receipt.payloadVersion === PRICED_CONFIGURATION_VERSION && receipt.payloadHash) {
    return receipt.payloadHash === build.payloadHash ? "yes" : "stale";
  }
  if (!receipt.native) return "unchecked";
  return factsKey(receipt.native) === factsKey(build) ? "yes" : "stale";
}
