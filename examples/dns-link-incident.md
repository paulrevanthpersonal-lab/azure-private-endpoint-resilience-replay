# Azure Private Endpoint · Incident Report

**Snapshot:** Missing private DNS zone link
**Hostname:** cloudatlaslab.blob.core.windows.net
**Expected private IP:** 10.10.2.4
**Verified client reads:** 1 of 2

This report classifies the supplied observations. It does not perform live Azure probes.

## Primary network

**Private Blob read verified**

The client resolved the expected private address and the reported Blob read completed against that address.

Next step: Preserve both samples with the incident record.

Evidence: `PE-01`, `DNS-01`, `READ-01`

## Peered network

**Private DNS zone link missing**

The client lookup did not return the expected private endpoint IP, and its network is absent from the zone link snapshot.

Next step: Review the private zone link in Terraform. After the approved change, rerun the same lookup and Blob read.

Evidence: `PE-01`, `ZONE-01`, `DNS-02`, `READ-02`

## Source records

### PE-01 · Private endpoint

```json
{
  "id": "PE-01",
  "state": "approved",
  "privateIp": "10.10.2.4"
}
```

### ZONE-01 · Private DNS zone

```json
{
  "id": "ZONE-01",
  "name": "privatelink.blob.core.windows.net",
  "links": [
    {
      "network": "primary",
      "state": "completed"
    }
  ]
}
```

### DNS-01 · DNS lookup · Primary network

```json
{
  "id": "DNS-01",
  "host": "cloudatlaslab.blob.core.windows.net",
  "status": "resolved",
  "answers": [
    "10.10.2.4"
  ]
}
```

### READ-01 · Blob read · Primary network

```json
{
  "id": "READ-01",
  "host": "cloudatlaslab.blob.core.windows.net",
  "targetIp": "10.10.2.4",
  "status": "ok"
}
```

### DNS-02 · DNS lookup · Peered network

```json
{
  "id": "DNS-02",
  "host": "cloudatlaslab.blob.core.windows.net",
  "status": "resolved",
  "answers": [
    "203.0.113.27"
  ]
}
```

### READ-02 · Blob read · Peered network

```json
{
  "id": "READ-02",
  "host": "cloudatlaslab.blob.core.windows.net",
  "targetIp": "203.0.113.27",
  "status": "http-error"
}
```
