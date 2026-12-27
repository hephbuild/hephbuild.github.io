---
title: "Azure"
description: "Store a remote cache in Azure Blob Storage, and give targets an Azure workload identity."
---

# Azure

The Azure plugin serves Azure Blob Storage
[remote caches](/docs/concepts/remote-cache) (`az://`, `adl://`, `azure://`,
`abfs://` and `abfss://`), and presents a
[credential](/docs/concepts/credentials) as an Azure workload identity.

## Enabling it

```yaml title=".hephconfig"
plugins:
  - url: https://github.com/hephbuild/heph-artifacts-v1/releases/download/v<HEPH_VERSION_URL>/heph-azure-plugin.json
    checksum: sha256:<hex>   # optional; pin from heph-azure-plugin.json.sha256
```

## Remote cache

```yaml title=".hephconfig"
caches:
  shared:
    uri: az://my-container@myaccount.blob.core.windows.net/heph-cache
    credential: //auth:cache
```

```python title="auth/BUILD"
target(
    name = "cache",
    driver = "auth.credential",
    sources = [
        heph.auth.exec(
            [
                "az",
                "account",
                "get-access-token",
                "--resource",
                "https://storage.azure.com/",
                "--query",
                "{token: accessToken, expires: to_string(expires_on)}",
                "--output",
                "json",
            ],
            fields = {"token": "token"},
            expires = "expires",
            kind = "bearer",
            login = [["az", "login"]],
            pass_env = ["AZURE_CONFIG_DIR"],
        ),
    ],
    present = {"env": {"AZURE_STORAGE_TOKEN": "${token}"}},
)
```

This needs Azure CLI 2.54 or later. On GitHub Actions, `azure/login` signs the
same CLI in. Account keys and SAS tokens are not supported.

## Credentials

`heph.azure.workload(client_id, tenant_id)` presents a job's identity token as
a federated token file, with `AZURE_FEDERATED_TOKEN_FILE`, `AZURE_CLIENT_ID` and
`AZURE_TENANT_ID` set:

```python title="auth/BUILD"
target(
    name = "azure",
    driver = "auth.credential",
    sources = [
        heph.auth.oidc(
            "gh.actions",
            audience = "api://AzureADTokenExchange",
        ),
    ],
    present = heph.azure.workload(
        client_id = "<client-id>",
        tenant_id = "<tenant-id>",
    ),
)
```

`gh.actions` comes from the [GitHub plugin](/docs/plugins/gh).
