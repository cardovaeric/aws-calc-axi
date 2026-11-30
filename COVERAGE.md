# Coverage ledger

One row per service, template, region, and fixture. `pass` means the public page was opened and
the rendered DOM matched the native result. The `Oracle` column records the live
recomputation: a recompute probe (source not the calculator) or, for rows the read-only probe
drops, the editor recomputation behind `Update estimate` (`oracle: editor`).

| Service | Template | Region | Fixture | Path | Native | Rendered | Oracle | Status | Link |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| EKS + EBS conformance batch | awsEks + amazonElasticBlockStore | us-east-2 | 3 EKS fixtures and all 7 EBS volume types with snapshots | native | 31024.26 | 31,024.26 USD | pass | pass | https://calculator.aws/#/estimate?id=da681d431df3701ad0507ffd5fbc6a060a26ea16 |
| VPC conformance batch 1 | vpn, network analyzer, reachability, traffic mirroring, public IPv4, IPAM, data transfer | us-east-2 | 7 VPC sub-services with nonzero values | native | 416.26 | 416.26 USD | pass | pass | https://calculator.aws/#/estimate?id=243609a2f92756ab64839b25ad47a455157f7113 |
| VPC conformance batch 2 | route server, NAT, transit gateway, PrivateLink, gateway LB, Cloud WAN | us-east-2 | 6 VPC sub-services with nonzero values | native | 2064.82 | 2,064.82 USD | pass | pass | https://calculator.aws/#/estimate?id=0eacc258d28623ebf52606058e9944db30d46028 |
| amazonS3Standard (via amazonSimpleStorageServiceGroup) | s3Standard | us-east-2 | 100 GB/month Standard storage | native | 2.30 | 2.30 USD | pass | pass | https://calculator.aws/#/estimate?id=3202908b0ea42ffe803a3cb5cfc093e72721e1e2 |
| aWSLambda | lambdaWithFreeTier | us-east-2 | 10M requests, 200 ms, 512 MB, free tier | native | 11.80 | 11.80 USD | pass | pass | https://calculator.aws/#/estimate?id=3336459db750e935468fe72e4d860bbd5d66264c |
| amazonCloudWatch | CloudWatch | us-east-2 | 10 metrics, 1M API requests, 5 GB logs, 3 dashboards, 10 alarms | native | 16.52 | 16.52 USD | pass | pass | https://calculator.aws/#/estimate?id=bb5773335aa17b384ef7805a9c9a09c2ca8ade39 |
| amazonSimpleNotificationService (via standardTopics) | sns_t1 | us-east-2 | 1M requests, 1M HTTP notifications | native | 0.54 | 0.54 USD | pass | pass | https://calculator.aws/#/estimate?id=b6a3ae880542e885780eeaaebaa0eb3e39bbf302 |
| amazonSimpleQueueService | simpleQueueService | us-east-2 | 1M standard requests, no data transfer | native | 0.40 | 0.40 USD | pass | pass | https://calculator.aws/#/estimate?id=387fceb09cc417abb281cac930295a55b1377a3e |
| awsXRay | template_0 | us-east-2 | 10M requests per month, default sampling, no Insights | native | 50.00 | 50.00 USD | pass | pass | https://calculator.aws/#/estimate?id=c0c9753c81e715c286d4cb487d6853830c861818 |
| awsCloudFormation | CloudFormation | us-east-2 | 100 extensions, 1000 operations per day, 30 seconds each | native | 2736.60 | 2,736.60 USD | pass | pass | https://calculator.aws/#/estimate?id=6ad370fe8cbb355e02dfd241e6bdd85f1af6a48f |
| amazonEventBridge | template_0 | us-east-2 | 10M custom events per month, 1 KB payload, same-account events | native | 10.00 | 10.00 USD | pass | pass | https://calculator.aws/#/estimate?id=170ba0aa4c1ce7f6c1329ab52dfca32faa615902 |
| amazonAthena | Athena | us-east-2 | 100 queries per day, 1 GB scanned, 4 DPUs | native | 14.85 | 14.85 USD | pass | pass | https://calculator.aws/#/estimate?id=8adc3640728e1d0d4e375e78464521b57b9a8889 |
| awsS3DataTransfer | awsS3DataTransfer | us-east-2 | 1 TB/month outbound to the internet | native | 92.16 | 92.16 USD | pass | pass | https://calculator.aws/#/estimate?id=2ba8815d844b0c98d3c23d3df0e103b2b38ab662 |
| amazonDynamoDbDaxClusters | dynamoDBDaxNodes | us-east-2 | 3 r5.large DAX nodes, hourly pricing | native | 558.45 | 558.45 USD | pass | pass | https://calculator.aws/#/estimate?id=ee83789565dcdcd9b0c169dcac29e8cf3848575c |
| CodeBuild x2 + ElastiCache + MSK | awsCodeBuild x2 + amazonElastiCache + amazonManagedStreamingForApacheKafkaMsk | us-east-2 | two CodeBuild services (10 and 5 builds), ElastiCache 2 x cache.m5.xlarge, MSK 3 x m5.large | native | 957.46 | 957.46 USD | pass | pass | https://calculator.aws/#/estimate?id=0a75b381ce55078a95880d40349e5ab6f2a44fed |
| ElastiCache + OpenSearch + Redshift reserved | amazonElastiCache + amazonElasticsearchService + amazonRedshift | us-east-2 | ElastiCache 2 x cache.m5.xlarge Reserved 1yr All Upfront, OpenSearch 2 x r5.2xlarge.search Reserved 1yr No Upfront, Redshift 2 x ra3.4xlarge Reserved 1yr No Upfront | native | 4080.70 | 4,080.70 USD | pass | pass | https://calculator.aws/#/estimate?id=b03c7fc75c828c53cb388b87aa8dae6f421e2153 |
| awsPcs | AWS PCS | us-east-2 | length of time cluster is running at 0%, 50%, and 100% | native | 654.48 | 654.48 USD | pass | pass | https://calculator.aws/#/estimate?id=b7b98f1a0722374e75e09dadba67c8f6f997aec4 |
| awsElementalMediaConnect | elementalMediaConnect | us-east-2 | 10 NDI flows at 0, 365, and 730 hours per month | native | 16425.00 | 16,425.00 USD | pass | pass | https://calculator.aws/#/estimate?id=9569932f90a240ff002a4a0c24f008f3fd1f74da |
| awsDeadlineCloud | template | us-east-2 | 1 c5.large Linux worker at 0%, 50%, and 100% utilization | native | 409.08 | 409.08 USD | pass | pass | https://calculator.aws/#/estimate?id=36f308705d6341c80d9e55d1b1075b0c35a5da79 |
| awsDirectConnect | template | us-east-1 | 1 Dedicated 10G port at Equinix LD4 - LD6 used 0, 365, and 730 hours | native | 2463.75 | 2,463.75 USD | pass | pass | https://calculator.aws/#/estimate?id=0dc55dd9b0a6dd6b306b70f1086bb430eb7bbb36 |
| amazonEmrMasterNode + amazonEmrCoreNode + amazonEmrTaskNode | template_0 (all three node children) | us-east-2 | m5.xlarge at 50% (1 node), 100% (2 nodes), and 25% (3 nodes) | native | 113.88 | 113.88 USD | pass | pass | https://calculator.aws/#/estimate?id=499d348cd9cf784d0e75f72be5bb8e216a0d8323 |
| amazonWorkspaces (Monthly + Hourly) + workSpacesCore + workSpacesInstances | workspaces + workspacesInstances | us-east-2 | Personal Monthly (33.00) and Hourly 160h (55.25), Core Monthly (29.00), managed c5.12xlarge Monthly (2,180.33) | native | 2297.58 | 2,297.58 USD | pass | pass | https://calculator.aws/#/estimate?id=d51c53b3d4f11abcd999128bf1c12904e6ccb900 |
| amazonFSxForLustre | persistent | us-east-2 | 1200 GB SSD, 125 MBps/TiB, 50% compression savings, no backup | native | 174.32 | 174.32 USD | pass | pass | https://calculator.aws/#/estimate?id=2c468a43ab3f709f06ab11b4c5fac7c9b27723a1 |
| amazonKeyspaces | keyspacesOnDemandCapacityNew | us-east-2 | 1M writes, 1M reads, 100 GB, LOCAL_ONE reads at the 100% default | native | 25.69 | 25.69 USD | pass | pass | https://calculator.aws/#/estimate?id=17757fae2a38867cb590bbfb27ca4b3e89eff427 |
| amazonDocumentDB | documentDB | us-east-2 | 1 x db.r8g.12xlarge, Database Savings Plans, 1yr, No Upfront | native | 3869.04 | 3,869.04 USD | pass | pass | https://calculator.aws/#/estimate?id=2064aa73a0455894c95fef6ef92b6e1f209b5e2f |
| amazonNeptune | template_0 | us-east-2 | 1 x db.r7g.12xlarge Database Savings Plans 1yr No Upfront, 1 GB storage + 1 GB backup, no workbench | native | 5229.55 | 5,229.55 USD | pass | pass | https://calculator.aws/#/estimate?id=a9e5a5fc3fbee037b6dbf3b20f18c31cd2c19cec |
| amazonTimestream | AmazonTimestream | us-east-2 | InfluxDB2 Multi-AZ read replica db.influx.12xlarge, Database Savings Plans 1yr No Upfront, no storage | native | 6701.98 | 6,701.98 USD | pass | pass | https://calculator.aws/#/estimate?id=01ab9ef932d0bd0f22eb584018bf8b315fbbaf5f |
| awsDatabaseMigrationService | awsDatabaseMigrationSvc | us-east-2 | 1 x c7i.12xlarge, Multiple AZ, Database Savings Plans 1yr No Upfront, 100 GB gp2 storage | native | 4513.78 | 4,513.78 USD | pass | pass | https://calculator.aws/#/estimate?id=9f63d7b29caaf86b8869d6850ed5b255f7a103eb |
| group: Data -> Data Compute (S3 + Lambda) | simpleStorageServiceClassesGroup + lambdaWithFreeTier | us-east-2 | nested groups with Business Support+ | native | 14.10 | 43.10 USD | none | pass | https://calculator.aws/#/estimate?id=41bc364a547ab7429de00d8d39cb29f70210d12a |
| aWSDirectoryService | managedMicrosoftActiveDirectory + activeDirectoryConnecter + SimpleADirectoryConnecter | us-east-2 (Simple AD in us-east-1) | live defaults for all three templates: 1 directory, Enterprise, Large, Large | native | 511.00 | 511.00 USD | pass | pass | https://calculator.aws/#/estimate?id=3dc5992ddac74946262f44eb8e1a3c6ddaa901af |
| amazonMainframeModernization | mainframeBluAge + mainframeMicroFocus | us-east-2 | both children at live defaults: 1 instance of m5.large at 160 hours per month | native | 2217.60 | 2,217.60 USD | pass | pass | https://calculator.aws/#/estimate?id=e9fa9fa3d7bb0445c461f5a813e84b9d36d1e435 |
| amazonChimeSdk | ptsnAudio + sipTrunking | us-east-1 | 1 DID and 2 toll-free numbers, 100 joins at 100 minutes, 50 toll-free joins at 60 minutes, SIP 2 numbers | native | 3955.97 | 3,955.97 USD | pass | pass | https://calculator.aws/#/estimate?id=659480aba9359d36ea23edb0c5941070065f8667 |
| amazonTranslate | realTimeDocumentTranslation | us-east-2 | 1 million characters at the default document type | native | 15.00 | 15.00 USD | pass | pass | https://calculator.aws/#/estimate?id=80bc60515b630173702ba7b74e50b788fdf6ce3c |
| amazonAppStream + amazonElasticGraphics + amazonElasticVMwareService + amazonGameLift + amazonGameLiftStreams + amazonManagedBlockchain + amazonMemoryDbForRedis + simSpaceWeaver | one live default template per service | us-east-2 (amazonManagedBlockchain in us-east-1) | one nonzero configuration per service; column forms use the live aggregation labels | native | 10058.23 | 10,058.23 USD | pass | pass | https://calculator.aws/#/estimate?id=f2b1bded765713e557f563dafb255dbccb4e6f61 |
| amazonEmrOnEks + amazonEmrServerless + webRtcMedia + chimeSdkMessaging + chimeSdkCallAnalyticsAndRecording + standardRealTimeTranslation + standardBatchTranslation + activeCustomBatchTranslation | one live default template per child | us-east-2 (Chime SDK and Active Custom Translation in us-east-1) | one nonzero configuration per child; completes the EMR, Chime SDK, and Translate declared-child sets | native | 217.30 | 217.30 USD | pass | pass | https://calculator.aws/#/estimate?id=4289af7116f32f94bdb8f7f94a4e6629784bb5bb |
| dynamoDbOnDemand + amazonDynamoDbProvisionedThroughputCapacity + amazonDynamoDbStreams + dynamoDbBackup + dynamoDbChangeDateCapture + dynamoDbDataExportToAmazonS3 + dynamoDbDataImportFromAmazonS3 | one live default template per child | us-east-2 | 100 GB storage and 100 reads/writes per second, 1M stream reads, 100 GB backup/export/import | native | 318.30 | 318.30 USD | pass | pass | https://calculator.aws/#/estimate?id=a5a69b4a3d391311484710035e58d2e591e7c034 |
| lightsailVirtualServers + lightsailManagedDatabases + lightsailContainers + lightsailObjectStorage + lightsailCdn + lightsailLoadBalancer + lightsailBlockStorage + lightsailDataTransfer | one live default template per child | us-east-2 | one server, one database, one container, one object bundle, CDN bundle, load balancer hours, block storage, 1 TB outbound | native | 143.81 | 143.81 USD | pass | pass | https://calculator.aws/#/estimate?id=09f71b1f3ce2973f9287c29967c343f3abaf066b |
| omicsWorkflows + omicsReady2RunWorkflows + omicsStorage + omicsAnalytics | one live default template per child | us-east-2 (Ready2Run, Storage, and Analytics in us-east-1) | 10 tasks x 1 hour, one Ready2Run AlphaFold run, 30 gigabases, 100 GB variant and annotation stores | native | 15.76 | 15.76 USD | pass | pass | https://calculator.aws/#/estimate?id=004cc81a3ac9f6729d09860d3d4c68f156f89d1a |
| amazonSageMaker and its 15 served children | amazonSageMakerClassesGroup | us-east-2 | one nonzero configuration for every served SageMaker child, rendered as one parent service | native | 702.16 | 702.16 USD | pass | pass | https://calculator.aws/#/estimate?id=2704915c78527c92290b8d434b9db96206808483 |
| ec2Enhancement (4 rows: compute savings, on-demand, standard reserved, and compute savings with EBS and detailed monitoring) | template | us-east-2 | t4g.nano at the live defaults: compute savings 3yr no upfront, on-demand, standard reserved 1yr all upfront, and compute savings with 100 GB gp3 and detailed monitoring | native | 16.23 | 16.23 USD | pass | pass | https://calculator.aws/#/estimate?id=bdcd135425a77feebf67230ac4c43c56a1aff682 |
| amazonAuroraMySQLCompatible + amazonRDSAuroraPostgreSQLCompatibleDB + amazonRDSMariaDB + amazonRDSMySQLDB + amazonRDSPostgreSQLDB + amazonRdsCustomForSqlServer + amazonRdsForDb2 + amazonRdsForOutposts | one live default template per service | us-east-2 | one editor recompute per RDS family row; db.t3.medium Aurora, db.t3.micro engines, db.m5.large Custom SQL Server, db.m6i.large Db2, db.m5.large Outposts | native | 756.29 | 756.29 USD | pass | pass | https://calculator.aws/#/estimate?id=62b0254b4aa963eb21febac9664280042eb3fbdb |
| amazonRDSForSQLServer | rdsForOracle | us-east-2 | db.m5.large Standard with live defaults (724.71); the same row with proxy/insights off and 20 GB storage (715.51); db.t3.small Express (34.42) | native | 1474.64 | 1,474.64 USD | pass | pass | https://calculator.aws/#/estimate?id=8fb0785d9f9aa3d8d8b3fb1810312ec135961afa |
| mediaLiveInput1 + mediaLiveOutput1 | emlInputs + emlOutputs1Template | us-east-2 | one AVC SD input; On Demand/AVC/Standard output at the SD 258.42 and HD 643.86 rows | native | 989.88 | 989.88 USD | pass | pass | https://calculator.aws/#/estimate?id=6526867fbab2a5d04b52d807e996ad0804ad18dd |
| outputConfiguration1 | elementalMediaConvert_Outputs | us-east-2 | 1,000 minutes per month on the Basic tier (30.00) and the Professional tier (48.00) | native | 78.00 | 78.00 USD | pass | pass | https://calculator.aws/#/estimate?id=b20e1c7af1d4946c397a9ab2fb67ffb4bf03717e |
| workSpacesPools + amazonWorkspaces + workSpacesCore + workSpacesInstances | WorkSpacesPools + workspaces + workspacesInstances | us-east-2 (WorkSpaces Pools in us-east-1) | Personal Monthly 33.00 and Hourly 55.25, Core Bundles 29.00, Core Managed Instances 2,180.33, Pools 100 users over 5 days x 8 hours 1,767.50 | native | 4065.08 | 4,065.08 USD | pass | pass | https://calculator.aws/#/estimate?id=a16e2608a3ca936bb0a062bcd4d98c627c160f65 |
| mediaLiveAudioAddOns + mediaLiveAnywhereChannel | emlAddOnFunctions + medialiveanywhere | us-east-2 | Advanced Audio add-on, 1 channel x 730 On Demand hours (219.00); MediaLive Anywhere, 2 channels x 730 hours at Up to AVC-SD (97.53) | native | 316.53 | 316.53 USD | pass | pass | https://calculator.aws/#/estimate?id=39888108c2b39d4bb1d43341200b8cd2998bcd81 |
| outputConfiguration2 | elementalMediaConvert_Outputs | us-east-2 | 1,000 minutes per month on the Basic tier (30.00) | native | 30.00 | 30.00 USD | pass | pass | https://calculator.aws/#/estimate?id=82f3b18e70fa2dadb388906678cdfb8eb1c8d158 |

## Evidence

- Receipts: `receipts/` (native result, stored JSON comparison, rendered DOM, probe).
- Screenshots: `receipts/screenshots/<row id>.png` captured from each public link.

## Notes

- p0-eks-ebs-conformance-use2: per-row editor recompute; 10 fixtures in one estimate
- p0-vpc-conformance-1-use2: per-row editor recompute
- p0-vpc-conformance-2-use2: per-row editor recompute
- s3-standard-100gb-use2: P0 vertical slice; selector parent emits subServices[]
- lambda-free-tier-10m-use2: replace + pricingComboV2, frequency and duration inputs, free tier subtraction
- cloudwatch-usage-use2: region-less pricing meters merged from the pricing file's Any bucket
- sns-standard-topics-use2: selector parent with a required sub-service template
- sqs-standard-requests-use2: hashed metered unit labels; untouched dataTransferV2 rows render DT Inbound/Outbound lines
- xray-requests-use2: P3 fixture promoted to a render receipt; single flat per-request rate
- cloudformation-extensions-use2: P3 fixture promoted to a render receipt; frequency and duration conversion
- eventbridge-custom-events-use2: P3 fixture promoted to a render receipt; payload size drives the metered unit
- athena-queries-use2: P3 fixture promoted to a render receipt; per-query day-to-month conversion
- s3-outbound-transfer-1tb-use2: non-empty dataTransferV2; the read-only probe drops these rows, so the editor recompute is the oracle
- dax-nodes-use2: first columnFormIPM row; PLC_2.0 metadata, aggregations, and index price path
- column-form-rows-use2: one row per column form; the live 'second row' is a second service (receipts/column-form-rows-probe.json)
- dependent-selectors-use2: dependent Term/Purchase selectors resolved from the price records; 3,482.00 upfront (analysis/FINDINGS.md section 14)
- utilization-pcs-use2: utilization subtype with percentagePerMonth hours conversion; 3 rows cover min, middle, and max
- utilization-mediaconnect-use2: utilization subtype with hoursPerMonth; the editor recompute is the oracle because the service also carries dataTransferV2 rows
- deadline-cloud-utilization-use2: utilization subtype plus spaced PLC_2.0 price-set labels (c5 large Linux ...); the labels resolve through the dependent-selector work
- direct-connect-utilization-use2: a price map with no regionAttributes.Location is not region-scoped, and the index path takes the region name for Location and From Location (analysis/FINDINGS.md section 16)
- utilization-selector-emr-use2: column-form utilization rows supply the hours the hourly model multiplies; each child prices at a different utilization (analysis/FINDINGS.md section 17)
- utilization-selector-workspaces-use2: the Billing option utilization row is also a price selector; remap.keyValue turns the aggregation's AlwaysOn/AutoStop into the row's Monthly/Hourly (analysis/FINDINGS.md section 17)
- fsx-lustre-use2: replace is a global substring substitution and a displayIf ordering comparison coerces an uncomputed component to 0, so the 1200 GB branch rounds up (174.32 = 1200 x 0.000199 x 730)
- keyspaces-percent-input-use2: percentInput saves the entered percent, so the rehydrated summary keeps LOCAL_ONE reads (1); this is the 25.69 vs 25.63 oracle from D-026
- documentdb-dsp-use2: the joined Database Savings Plans artifact offers the pricing model only for the instance types it prices (r8g here) and prices it from its own manifest: 5.30005152 x 730 = 3869.0376, rounded up to the cent like live `z`
- neptune-dsp-use2: 7.1636 x 730 = 5229.43 for the joined item, plus 0.10 storage and 0.021 backup; the strategy block reads (Database Savings Plans 1yr No Upfront)
- timestream-dsp-use2: the compute column form is disableCalculation, so the joined 4.5904 hourly rate feeds the template maths: 4.5904 x 2 nodes x 730 = 6701.984
- dms-dsp-use2: 6.136 x 730 = 4479.28 for the joined item plus 34.50 for 100 GB gp2 storage
- groups-support-business-use2: support is recomputed by the share page; groups render as rows plus a tree
- remap-directory-service-use2: remap.constant pins Directory Type, which has no form row: 292.00 Microsoft AD Enterprise (2 domain controllers x 730 x 0.20), 109.50 AD Connector Large, 109.50 Simple AD Large
- remap-mainframe-modernization-use2: remap.constant pins Product Name (Blu Age Runtime / Enterprise Server / Enterprise Developer) and an unset instance count text input holds 1, like the live form: 2 x 49.60 + 2 x 888.00 + 342.40
- remap-chime-sdk-use1: remap.constant pins NumberType (DDI / Toll Free) and CallType (SMA Local / SMA Outbound / SMA Toll-Free); the unset countries take the live first-offered values Australia and Andorra
- remap-primary-translate-use2: the declared default FileType=Basic is the remap price token, so the primary selector resolves to the offered label Basic - Text, HTML and the token builder maps it back to Basic: 1 x 15.00
- w10-step1-simple-services-use2: first rendered proof for the eight simple P1 services; EVS takes the live i4i.metal and BYO-VCF defaults, MemoryDB exercises both the cluster and data-tiering column forms
- w10-step1-selector-children-use2: EMR master/core/task, Chime PSTN/SIP, and Translate document children already had receipts; this closes the remaining served children so each parent rollup can clear
- w10-step1-dynamodb-children-use2: completes the DynamoDB served-child set around the existing DAX receipt; provisioned capacity keeps the live default reserved-capacity terms
- w10-step1-lightsail-children-use2: the CDN child renders 0.00 because its definition carries no priced meter; every other child is nonzero
- w10-step1-omics-children-us2-use1: Ready2Run, Storage, and Analytics have no us-east-2 meters, so those children use us-east-1; the private workflow stays in us-east-2
- w10-step1-sagemaker-children-use2: the parent form carries all 15 children in one estimate; a 15-service top-level estimate is truncated by the live page at 10 rows, so the parent shape is what makes the full set renderable
- p0-ec2-advanced-use2: four EC2 advanced-pricing strategies in one estimate; the editor recompute agrees row by row (1.53, 3.07, 22.00 upfront, 11.63). eC2Next shares the same maths but has no live page; its native figures and the reason are in receipts/ec2-next-render-probe.json
- w10-step2-rds-family-use2: replaces the shared sim-top-services evidence for seven RDS rows and adds RDS on Outposts; RDS for SQL Server is not in this receipt because its editor recompute mismatches the native license line
- w11-rds-sqlserver-pricing-use2: hidden inputs are absent from state so the gp3 baseline subtraction is suppressed, and a utilization row without a selector id does not export hours; both match the editor recompute and remove the negative licence/storage credit
- w11-medialive-output-use2: the form export is evaluated before an input declared earlier, so the On Demand active-hours row stays visible and each output bills price x 730
- w11-mediaconvert-tiers-use2: the hidden Professional add-on dropdowns are absent from state, so concatenate skips them and pricingComboV2 bills 0 instead of demanding a label
- w11-workspaces-pools-use2-use1: proves the fourth served WorkSpaces child so the parent rollup is whole; Pools has no us-east-2 price map, so that row uses us-east-1
- w13-medialive-addons-anywhere-use2: proves the two awsElementalMediaLive children the w11-medialive-output receipt does not cover, so all four served children hold a receipt; each child's own figure is on its native row
- w13-mediaconvert-output2-use2: proves the second elementalMediaConvert child; the Basic tier export needs its own usage input, without it both hidden usage rows stay empty and the row prices 0.00

Regenerate with `npm run ledger`. Receipts are in `receipts/`; each one stores the native result,
the stored result, the rendered DOM snapshot, the recompute probe, and the verdict.
