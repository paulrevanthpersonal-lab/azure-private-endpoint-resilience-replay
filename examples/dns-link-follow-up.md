# Azure Private Endpoint · Incident Report

**Snapshot:** DNS link restored
**Hostname:** cloudatlaslab.blob.core.windows.net
**Expected private IP:** 10.10.2.4
**Verified client reads:** 2 of 2

This report classifies the supplied observations. It does not perform live Azure probes.

## Primary network

**Private Blob read verified**

The client resolved the expected private address and the reported Blob read completed against that address.

Next step: Preserve both samples with the incident record.

Evidence: `PE-01`, `DNS-01`, `READ-01`

## Peered network

**Private Blob read verified**

The client resolved the expected private address and the reported Blob read completed against that address.

Next step: Preserve both samples with the incident record.

Evidence: `PE-01`, `DNS-02`, `READ-02`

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
    },
    {
      "network": "peered",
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
    "10.10.2.4"
  ]
}
```

### READ-02 · Blob read · Peered network

```json
{
  "id": "READ-02",
  "host": "cloudatlaslab.blob.core.windows.net",
  "targetIp": "10.10.2.4",
  "status": "ok"
}
```
