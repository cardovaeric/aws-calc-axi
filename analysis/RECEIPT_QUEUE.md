# Receipt queue

Clean tracker rows with no proof, in the order to work down them.

Generated from `analysis/coverage-matrix.csv` by `scripts/receipt-queue.ts`.
`npm run coverage` rewrites it in the same pass that builds the matrix;
`npm run receipt-queue` rebuilds it from the committed matrix alone.
There is no timestamp on purpose: regenerating when nothing changed leaves no diff.

## What is queued

- **204** clean rows have no proof at all. They are the queue below.
- **0** clean rows have a stored simulation as their only proof.
  They are listed separately under "Phase 1 - promote simulation": the fix is a
  per-service editor recompute, not another stored render of the same batch.
- Everything else is either not statically clean (an engine or tracker task, not
  a receipts task) or already proven by a ledger receipt.

| Priority | Queued |
| --- | ---: |
| P0 | 2 |
| P1 | 0 |
| P2 | 100 |
| P3 | 102 |
| all | 204 |

## Ordering

1. **Priority** - `P0` before `P1` before `P2` before `P3`.
2. **Services before selectors** - a selector can only be proven through its
   children, so proving the child first is the only order that works.
3. **Fewest components first** - a receipt is one row of ledger evidence whatever
   its size, so the cheapest rows land first.
4. **Service code** - makes the order total, so the file regenerates byte for byte.

## Queue

| # | Priority | Service | Kind | Components | Selector proved | Next action |
| ---: | --- | --- | --- | ---: | --- | --- |
| 1 | P0 | amazonEc2DedicatedHosts | service | 30 | - | Keep the native fixture; no live page (ec2Down: #/addService redirects to the EC2 form); a research probe is the only possible evidence |
| 2 | P0 | eC2Next | service | 106 | - | Keep the native fixture; no live page (ec2Down: #/addService redirects to the EC2 form); the native figures are evidenced by receipts/ec2-next-render-probe.json |
| 3 | P2 | aWSDataTransfer | service | 5 | - | Add fixtures and a rendered receipt |
| 4 | P2 | awsCloudHsm | service | 9 | - | Add fixtures and a rendered receipt |
| 5 | P2 | awsPaymentCryptography | service | 9 | - | Add fixtures and a rendered receipt |
| 6 | P2 | awsCostExplorer | service | 10 | - | Add fixtures and a rendered receipt |
| 7 | P2 | awsApplicationMigrationSvc | service | 11 | - | Add fixtures and a rendered receipt |
| 8 | P2 | awsTelcoNetworkBuilder | service | 11 | - | Add fixtures and a rendered receipt |
| 9 | P2 | awsAppFabric | service | 12 | - | Add fixtures and a rendered receipt |
| 10 | P2 | awsCodePipeline | service | 12 | - | Add fixtures and a rendered receipt |
| 11 | P2 | awsSecretsManager | service | 12 | - | Add fixtures and a rendered receipt |
| 12 | P2 | aWSDataSync | service | 13 | - | Add fixtures and a rendered receipt |
| 13 | P2 | awsIoTFleetWise | service | 13 | - | Add fixtures and a rendered receipt |
| 14 | P2 | amazonManagedGrafana | service | 14 | - | Add fixtures and a rendered receipt |
| 15 | P2 | awsB2BDataInterchange | service | 14 | - | Add fixtures and a rendered receipt |
| 16 | P2 | amazonAugmentedAi | service | 15 | - | Add fixtures and a rendered receipt |
| 17 | P2 | amazonQuantumLedgerDatabaseQldb | service | 15 | - | Add fixtures and a rendered receipt |
| 18 | P2 | amazonSecurityLake | service | 15 | - | Add fixtures and a rendered receipt |
| 19 | P2 | amazonVerifiedPermissions | service | 15 | - | Add fixtures and a rendered receipt |
| 20 | P2 | awsBillingConductor | service | 15 | - | Add fixtures and a rendered receipt |
| 21 | P2 | amazonAppFlow | service | 16 | - | Add fixtures and a rendered receipt |
| 22 | P2 | amazonElasticContainerRegistry | service | 16 | - | Add fixtures and a rendered receipt |
| 23 | P2 | amazonSimpleWorkflowService | service | 16 | - | Add fixtures and a rendered receipt |
| 24 | P2 | awsIoTEvents | service | 16 | - | Add fixtures and a rendered receipt |
| 25 | P2 | amazonLookoutForEquipment | service | 17 | - | Add fixtures and a rendered receipt |
| 26 | P2 | awsWebApplicationFirewall | service | 17 | - | Add fixtures and a rendered receipt |
| 27 | P2 | awsAuditManager | service | 18 | - | Add fixtures and a rendered receipt |
| 28 | P2 | awsCodeArtifact | service | 18 | - | Add fixtures and a rendered receipt |
| 29 | P2 | awsFaultINjectorSimulator | service | 18 | - | Add fixtures and a rendered receipt |
| 30 | P2 | awsIoTThingsGraph | service | 18 | - | Add fixtures and a rendered receipt |
| 31 | P2 | amazonCodeGuru | service | 19 | - | Add fixtures and a rendered receipt |
| 32 | P2 | amazonQBusiness | service | 20 | - | Add fixtures and a rendered receipt |
| 33 | P2 | awsConfig | service | 20 | - | Add fixtures and a rendered receipt |
| 34 | P2 | awsKeyManagementService | service | 20 | - | Add fixtures and a rendered receipt |
| 35 | P2 | amazonElasticTranscoder | service | 21 | - | Add fixtures and a rendered receipt |
| 36 | P2 | amazonForecast | service | 22 | - | Add fixtures and a rendered receipt |
| 37 | P2 | amazonNetworkFirewall | service | 22 | - | Add fixtures and a rendered receipt |
| 38 | P2 | awsIamAccessAnalyzer | service | 22 | - | Add fixtures and a rendered receipt |
| 39 | P2 | awsIoTGreengrass | service | 22 | - | Add fixtures and a rendered receipt |
| 40 | P2 | awsShield | service | 22 | - | Add fixtures and a rendered receipt |
| 41 | P2 | amazonLookoutForVision | service | 23 | - | Add fixtures and a rendered receipt |
| 42 | P2 | amazonLex | service | 24 | - | Add fixtures and a rendered receipt |
| 43 | P2 | awsAmplify | service | 24 | - | Add fixtures and a rendered receipt |
| 44 | P2 | amazonWorkdocs | service | 25 | - | Add fixtures and a rendered receipt |
| 45 | P2 | awsSecurityHub | service | 25 | - | Add fixtures and a rendered receipt |
| 46 | P2 | awsWickr | service | 26 | - | Add fixtures and a rendered receipt |
| 47 | P2 | awsDataPipeline | service | 27 | - | Add fixtures and a rendered receipt |
| 48 | P2 | awsIoTDeviceManagement | service | 30 | - | Add fixtures and a rendered receipt |
| 49 | P2 | amazonFraudDetector | service | 31 | - | Add fixtures and a rendered receipt |
| 50 | P2 | awsCloudMap | service | 32 | - | Add fixtures and a rendered receipt |
| 51 | P2 | awsIoTAnalytics | service | 32 | - | Add fixtures and a rendered receipt |
| 52 | P2 | awsLakeFormation | service | 32 | - | Add fixtures and a rendered receipt |
| 53 | P2 | amazonPinpoint | service | 33 | - | Add fixtures and a rendered receipt |
| 54 | P2 | amazonHealthImaging | service | 34 | - | Add fixtures and a rendered receipt |
| 55 | P2 | awsIoTDeviceDefender | service | 34 | - | Add fixtures and a rendered receipt |
| 56 | P2 | awsCertificateManager | service | 35 | - | Add fixtures and a rendered receipt |
| 57 | P2 | amazonKinesisDataAnalytics | service | 36 | - | Add fixtures and a rendered receipt |
| 58 | P2 | amazonMacie | service | 37 | - | Add fixtures and a rendered receipt |
| 59 | P2 | awsDeepRacer | service | 37 | - | Add fixtures and a rendered receipt |
| 60 | P2 | amazonSageMakerGroundTruth | service | 38 | - | Add fixtures and a rendered receipt |
| 61 | P2 | amazonInspector | service | 39 | - | Add fixtures and a rendered receipt |
| 62 | P2 | amazonHealthlake | service | 40 | - | Add fixtures and a rendered receipt |
| 63 | P2 | awsEntityResolution | service | 40 | - | Add fixtures and a rendered receipt |
| 64 | P2 | awsElementalMediaPackage | service | 42 | - | Add fixtures and a rendered receipt |
| 65 | P2 | awsFargate | service | 43 | - | Add fixtures and a rendered receipt |
| 66 | P2 | awsFinSpace | service | 43 | - | Add fixtures and a rendered receipt |
| 67 | P2 | amazonApiGateway | service | 46 | - | Add fixtures and a rendered receipt |
| 68 | P2 | amazonManagedWorkflowsForApacheAirflow | service | 48 | - | Add fixtures and a rendered receipt |
| 69 | P2 | amazonKendra | service | 61 | - | Add fixtures and a rendered receipt |
| 70 | P2 | amazonMQ | service | 62 | - | Add fixtures and a rendered receipt |
| 71 | P2 | awsAppRunner | service | 63 | - | Add fixtures and a rendered receipt |
| 72 | P2 | aWSStorageGateway | service | 68 | - | Add fixtures and a rendered receipt |
| 73 | P2 | amazonPersonalize | service | 69 | - | Add fixtures and a rendered receipt |
| 74 | P2 | amazonFSx | service | 72 | - | Add fixtures and a rendered receipt |
| 75 | P2 | awsCloudTrail | service | 76 | - | Add fixtures and a rendered receipt |
| 76 | P2 | amazonManagedServiceForPrometheus | service | 80 | - | Add fixtures and a rendered receipt |
| 77 | P2 | amazonKinesisFirehose | service | 82 | - | Add fixtures and a rendered receipt |
| 78 | P2 | amazonGuardDuty | service | 83 | - | Add fixtures and a rendered receipt |
| 79 | P2 | migrationHubRefactorSpaces | service | 85 | - | Add fixtures and a rendered receipt |
| 80 | P2 | amazonKinesisVideoStreams | service | 87 | - | Add fixtures and a rendered receipt |
| 81 | P2 | amazonBraket | service | 99 | - | Add fixtures and a rendered receipt |
| 82 | P2 | awsIoTSiteWise | service | 104 | - | Add fixtures and a rendered receipt |
| 83 | P2 | amazonEFS | service | 113 | - | Add fixtures and a rendered receipt |
| 84 | P2 | amazonRoute53 | service | 118 | - | Add fixtures and a rendered receipt |
| 85 | P2 | amazonTextract | service | 123 | - | Add fixtures and a rendered receipt |
| 86 | P2 | amazonKinesisDataStreams | service | 125 | - | Add fixtures and a rendered receipt |
| 87 | P2 | amazonFSxForOpenZfs | service | 164 | - | Add fixtures and a rendered receipt |
| 88 | P2 | amazonCloudFront | service | 198 | - | Add fixtures and a rendered receipt |
| 89 | P2 | amazonFSxForNetAppOntap | service | 233 | - | Add fixtures and a rendered receipt |
| 90 | P2 | amazonSimpleEmailService | service | 365 | - | Add fixtures and a rendered receipt |
| 91 | P2 | awsStepFunctions | selector | 31 | 0 of 2 | Verify all children with fixtures and a receipt |
| 92 | P2 | aWSTransferForSFTP | selector | 86 | 1 of 5 | Verify all children with fixtures and a receipt |
| 93 | P2 | awsElasticDisasterRecovery | selector | 90 | 0 of 2 | Verify all children with fixtures and a receipt |
| 94 | P2 | amazonComprehendMedical | selector | 95 | 0 of 5 | Verify all children with fixtures and a receipt |
| 95 | P2 | awsSnowball | selector | 97 | 0 of 2 | Verify all children with fixtures and a receipt |
| 96 | P2 | amazonRekognition | selector | 119 | 1 of 5 | Verify all children with fixtures and a receipt |
| 97 | P2 | elasticLoadBalancing | selector | 121 | 0 of 4 | Verify all children with fixtures and a receipt |
| 98 | P2 | awsGlue | selector | 124 | 8 of 9 | Verify all children with fixtures and a receipt |
| 99 | P2 | awsSystemsManager | selector | 144 | 4 of 8 | Verify all children with fixtures and a receipt |
| 100 | P2 | awsIoTCore | selector | 238 | 0 of 3 | Verify all children with fixtures and a receipt |
| 101 | P2 | amazonComprehend | selector | 270 | 0 of 12 | Verify all children with fixtures and a receipt |
| 102 | P2 | amazonSimpleStorageServiceGroup | selector | 608 | 3 of 16 | Verify all children with fixtures and a receipt |
| 103 | P3 | amazonDevOpsGuru | service | 1 | - | Add fixtures and a rendered receipt |
| 104 | P3 | awsOutposts | service | 1 | - | Add fixtures and a rendered receipt |
| 105 | P3 | awsSnowmobile | service | 1 | - | Add fixtures and a rendered receipt |
| 106 | P3 | modularDataCenter | service | 1 | - | Add fixtures and a rendered receipt |
| 107 | P3 | awsCodeCommit | service | 6 | - | Add fixtures and a rendered receipt |
| 108 | P3 | amazonS3 | service | 7 | - | Add fixtures and a rendered receipt |
| 109 | P3 | awsDrsDrill | service | 8 | - | Add fixtures and a rendered receipt |
| 110 | P3 | classicLoadBalancer | service | 10 | - | Add fixtures and a rendered receipt |
| 111 | P3 | stepFunctionStandard | service | 10 | - | Add fixtures and a rendered receipt |
| 112 | P3 | targetedSentiment | service | 10 | - | Add fixtures and a rendered receipt |
| 113 | P3 | containsPii | service | 11 | - | Add fixtures and a rendered receipt |
| 114 | P3 | rekognitionStreamingVideoEvents | service | 11 | - | Add fixtures and a rendered receipt |
| 115 | P3 | awsBudgets | service | 12 | - | Add fixtures and a rendered receipt |
| 116 | P3 | comprehendTopicModeling | service | 12 | - | Add fixtures and a rendered receipt |
| 117 | P3 | eventDetectionPerEventType | service | 13 | - | Add fixtures and a rendered receipt |
| 118 | P3 | as2 | service | 14 | - | Add fixtures and a rendered receipt |
| 119 | P3 | awsSystemsManagerOnPremisesInstanceManagement | service | 14 | - | Add fixtures and a rendered receipt |
| 120 | P3 | novaCanvas | service | 14 | - | Add fixtures and a rendered receipt |
| 121 | P3 | chimeBusinessCallingAnalysis | service | 15 | - | Add fixtures and a rendered receipt |
| 122 | P3 | codeGuruReviewer | service | 15 | - | Add fixtures and a rendered receipt |
| 123 | P3 | proxyPhoneSession | service | 15 | - | Add fixtures and a rendered receipt |
| 124 | P3 | chimeVoiceConnectorAnalysis | service | 17 | - | Add fixtures and a rendered receipt |
| 125 | P3 | ftp | service | 19 | - | Add fixtures and a rendered receipt |
| 126 | P3 | ftps | service | 19 | - | Add fixtures and a rendered receipt |
| 127 | P3 | medicalIcd10CmOntologyLinkingApi | service | 19 | - | Add fixtures and a rendered receipt |
| 128 | P3 | medicalNamedEntityAndRelationshipExtractionNeReApi | service | 19 | - | Add fixtures and a rendered receipt |
| 129 | P3 | medicalProtectedHealthInformationDataExtractionAndIdentificationPhIdApi | service | 19 | - | Add fixtures and a rendered receipt |
| 130 | P3 | medicalRxNormOntologyLinkingApi | service | 19 | - | Add fixtures and a rendered receipt |
| 131 | P3 | medicalSystematizedNomenclatureOfMedicineClinicalTermsSnomedCtApi | service | 19 | - | Add fixtures and a rendered receipt |
| 132 | P3 | snowballEdgeStorageOptimizedDataTransferOnly | service | 19 | - | Add fixtures and a rendered receipt |
| 133 | P3 | amazonCarrierIp | service | 20 | - | Add fixtures and a rendered receipt |
| 134 | P3 | amazonElasticIP | service | 20 | - | Add fixtures and a rendered receipt |
| 135 | P3 | amazonTechnic | service | 21 | - | Add fixtures and a rendered receipt |
| 136 | P3 | s3Files | service | 21 | - | Add fixtures and a rendered receipt |
| 137 | P3 | stepFunctionExpress | service | 21 | - | Add fixtures and a rendered receipt |
| 138 | P3 | entityRecognition | service | 22 | - | Add fixtures and a rendered receipt |
| 139 | P3 | languageDetection | service | 22 | - | Add fixtures and a rendered receipt |
| 140 | P3 | piiDetection | service | 22 | - | Add fixtures and a rendered receipt |
| 141 | P3 | s3ExpressOneZone | service | 22 | - | Add fixtures and a rendered receipt |
| 142 | P3 | s3ObjectLambda | service | 22 | - | Add fixtures and a rendered receipt |
| 143 | P3 | sentimentAnalysis | service | 22 | - | Add fixtures and a rendered receipt |
| 144 | P3 | syntaxAnalysis | service | 22 | - | Add fixtures and a rendered receipt |
| 145 | P3 | awsDeviceFarm | service | 23 | - | Add fixtures and a rendered receipt |
| 146 | P3 | amazonAuroraBackup | service | 24 | - | Add fixtures and a rendered receipt |
| 147 | P3 | amazonDocumentDbBackup | service | 24 | - | Add fixtures and a rendered receipt |
| 148 | P3 | amazonNeptuneBackup | service | 24 | - | Add fixtures and a rendered receipt |
| 149 | P3 | awsSystemsManagerAutomation | service | 24 | - | Add fixtures and a rendered receipt |
| 150 | P3 | rekognitionVideo | service | 25 | - | Add fixtures and a rendered receipt |
| 151 | P3 | keyPhraseExtraction | service | 26 | - | Add fixtures and a rendered receipt |
| 152 | P3 | gatewayLoadBalancer | service | 27 | - | Add fixtures and a rendered receipt |
| 153 | P3 | snowballEdgeStorageOptimizedWithEc2ComputeInstances | service | 27 | - | Add fixtures and a rendered receipt |
| 154 | P3 | sagemakerGeospatialCapabilities | service | 28 | - | Add fixtures and a rendered receipt |
| 155 | P3 | sftp | service | 28 | - | Add fixtures and a rendered receipt |
| 156 | P3 | snowballEdgeStorageOptimized210TbDataTransferOnly | service | 29 | - | Add fixtures and a rendered receipt |
| 157 | P3 | rekognitionCustomLabels | service | 30 | - | Add fixtures and a rendered receipt |
| 158 | P3 | s3GlacierInstantRetrieval | service | 30 | - | Add fixtures and a rendered receipt |
| 159 | P3 | amazonS3StandardInfrequentAccess | service | 31 | - | Add fixtures and a rendered receipt |
| 160 | P3 | applicationLoadBalancer | service | 31 | - | Add fixtures and a rendered receipt |
| 161 | P3 | s3OneZoneInfrequentAccess | service | 31 | - | Add fixtures and a rendered receipt |
| 162 | P3 | awsSystemsManagerParameterStore | service | 33 | - | Add fixtures and a rendered receipt |
| 163 | P3 | awsAppConfig | service | 34 | - | Add fixtures and a rendered receipt |
| 164 | P3 | amazonEbsBackup | service | 35 | - | Add fixtures and a rendered receipt |
| 165 | P3 | amazonFSxLustreBackup | service | 35 | - | Add fixtures and a rendered receipt |
| 166 | P3 | amazonFSxNetAppOntapBackup | service | 35 | - | Add fixtures and a rendered receipt |
| 167 | P3 | amazonFSxOpenZfsBackup | service | 35 | - | Add fixtures and a rendered receipt |
| 168 | P3 | amazonFSxWindowsBackup | service | 35 | - | Add fixtures and a rendered receipt |
| 169 | P3 | amazonRdsBackup | service | 35 | - | Add fixtures and a rendered receipt |
| 170 | P3 | amazonS3Backup | service | 35 | - | Add fixtures and a rendered receipt |
| 171 | P3 | amazonStorageGatewayBackup | service | 35 | - | Add fixtures and a rendered receipt |
| 172 | P3 | awsEtlJobsAndDevelopmentEndpoints | service | 35 | - | Add fixtures and a rendered receipt |
| 173 | P3 | multimodalEmbeddings | service | 35 | - | Add fixtures and a rendered receipt |
| 174 | P3 | s3Annotations | service | 35 | - | Add fixtures and a rendered receipt |
| 175 | P3 | chimeCostAnalysis | service | 36 | - | Add fixtures and a rendered receipt |
| 176 | P3 | express | service | 37 | - | Add fixtures and a rendered receipt |
| 177 | P3 | lite | service | 37 | - | Add fixtures and a rendered receipt |
| 178 | P3 | novaLite | service | 37 | - | Add fixtures and a rendered receipt |
| 179 | P3 | novaMicro | service | 37 | - | Add fixtures and a rendered receipt |
| 180 | P3 | novaPro | service | 37 | - | Add fixtures and a rendered receipt |
| 181 | P3 | amazonS3GlacierDeepArhive | service | 42 | - | Add fixtures and a rendered receipt |
| 182 | P3 | comprehendCustomClassification | service | 44 | - | Add fixtures and a rendered receipt |
| 183 | P3 | comprehendCustomEntities | service | 44 | - | Add fixtures and a rendered receipt |
| 184 | P3 | awsIoTCoreLoRaWan | service | 45 | - | Add fixtures and a rendered receipt |
| 185 | P3 | snowballEdgeComputeOptimizedGpuWithEc2ComputeInstances | service | 47 | - | Add fixtures and a rendered receipt |
| 186 | P3 | rekognitionImage | service | 48 | - | Add fixtures and a rendered receipt |
| 187 | P3 | amazonS3Glacier | service | 52 | - | Add fixtures and a rendered receipt |
| 188 | P3 | networkLoadBalancer | service | 53 | - | Add fixtures and a rendered receipt |
| 189 | P3 | s3Vector | service | 59 | - | Add fixtures and a rendered receipt |
| 190 | P3 | amazonDynamoDbBackup | service | 66 | - | Add fixtures and a rendered receipt |
| 191 | P3 | imageGenerator | service | 66 | - | Add fixtures and a rendered receipt |
| 192 | P3 | snowballEdgeComputeOptimizedWithEc2ComputeInstances | service | 68 | - | Add fixtures and a rendered receipt |
| 193 | P3 | s3Tables | service | 70 | - | Add fixtures and a rendered receipt |
| 194 | P3 | amazonChimeTCO | service | 76 | - | Add fixtures and a rendered receipt |
| 195 | P3 | amazonVMwareBackup | service | 77 | - | Add fixtures and a rendered receipt |
| 196 | P3 | amazonS3StorageManagement | service | 78 | - | Add fixtures and a rendered receipt |
| 197 | P3 | amazonS3IntelligentTiering | service | 80 | - | Add fixtures and a rendered receipt |
| 198 | P3 | chimeSdk | service | 80 | - | Add fixtures and a rendered receipt |
| 199 | P3 | awsDrsRecoveryReplication | service | 82 | - | Add fixtures and a rendered receipt |
| 200 | P3 | awsIoTCoreHttp | service | 88 | - | Add fixtures and a rendered receipt |
| 201 | P3 | awsIoTCoreMqtt | service | 105 | - | Add fixtures and a rendered receipt |
| 202 | P3 | workload1 | service | 162 | - | Add fixtures and a rendered receipt |
| 203 | P3 | amazonIVS | service | 333 | - | Add fixtures and a rendered receipt |
| 204 | P3 | amazonChime | selector | 51 | 0 of 2 | Verify all children with fixtures and a receipt |

## Phase 1 - promote simulation

0 clean rows are proven only by `receipts/sim-top-services.json`:
one batch estimate, not a rendered and recomputed row per service. Each needs its
own fixture and an editor recompute (`--oracle-editor`) before it can hold a ledger
receipt. Ordering is the same rule, so the batch is worked top down.

| # | Priority | Service | Kind | Components | Next action |
| ---: | --- | --- | --- | ---: | --- |

## Rebuild

```sh
npm run coverage -- --evaluate --offline
npm run receipt-queue
```
