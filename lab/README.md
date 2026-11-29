# Optional Azure sandbox

The browser replay and Node.js tests run without Azure. Use these files if you want to capture real DNS and authenticated Blob results in a disposable Azure subscription. This Terraform has yet to be applied and the repository does not contain live captures.

## What gets provisioned

Two peered virtual networks, two small Linux VMs, one Standard public IP per VM for outbound VM-agent access, inbound-deny security rules, a private Azure Storage account, one Blob private endpoint, and a linked private DNS zone. The VMs use managed identities. The primary identity can seed a synthetic Blob. The peered identity has Blob read access. Azure Run Command is used for observations without exposing SSH inbound. [Azure Linux Run Command](https://learn.microsoft.com/en-us/azure/virtual-machines/linux/run-command) · [Microsoft Entra authorization for Blob Storage](https://learn.microsoft.com/en-us/azure/storage/blobs/authorize-access-azure-active-directory)

## Before you apply

- Use a lab-only Azure subscription or a dedicated resource group name you own. Verify subscription context and whether policy allows VM run commands and Azure Public IPs.
- Install Terraform 1.6+, Azure CLI, and Python 3.9+ locally. Use an existing OpenSSH public key. The key is required by Azure for the Linux admin configuration even though the lab denies inbound traffic.
- Confirm quota and image availability for your chosen region. Review the Azure price estimate for both VMs, both disks and IPs, private endpoint, storage, and DNS. Set budget alerts and a teardown time. An Azure budget alert does not stop resources.
- Assign the operator rights for the lab resources and role assignments. Keep Terraform state, tfvars, and raw captures local. Never commit API tokens or Terraform state. The probe uses the VM metadata service and exports status without logging the access token.

## Capture baseline, incident, and recovery

Run the following from this directory. Set shell variables with your lab subscription, a globally unique Storage name, and a locally available SSH public key.

```sh
az login
export TF_VAR_subscription_id="<lab-subscription-id>"
export TF_VAR_storage_name="<globally-unique-lab-storage-name>"
export TF_VAR_ssh_public_key="$(cat ~/.ssh/id_ed25519.pub)"
mkdir -p captures

terraform init
terraform fmt -check
terraform validate
terraform plan -out=baseline.tfplan
terraform apply baseline.tfplan

python3 capture.py --subscription "$TF_VAR_subscription_id" --label "Azure baseline" --seed > captures/baseline.json
```

Open `baseline.json` in the app or run `node ../analyze.mjs captures/baseline.json`. Confirm that both clients appear as verified before going further. After initial creation, Azure role assignments and DNS links can take time to propagate. Rerun after they settle if a first capture is inconclusive.

Remove only the peered network's private DNS link in your sandbox. Review the plan for a single link deletion before applying it.

```sh
terraform plan -var='peer_zone_link_enabled=false' -out=incident.tfplan
terraform apply incident.tfplan
python3 capture.py --subscription "$TF_VAR_subscription_id" --label "Azure incident" > captures/incident.json
```

Wait for the link change and any cached positive DNS result to expire or use a fresh resolver context. Capture again if the old answer is still cached. An incorrect public answer, a resolution failure, or another observed outcome should be recorded as it occurred. The baseline and fixture are comparison aids for writing your incident summary.

Restore the link and repeat the same test.

```sh
terraform plan -out=recovered.tfplan
terraform apply recovered.tfplan
python3 capture.py --subscription "$TF_VAR_subscription_id" --label "Azure follow-up" > captures/follow-up.json
node ../analyze.mjs captures/follow-up.json
```

The verified outcome requires both the expected private IP and a successful read of the synthetic Blob from both networks. If Azure returns an error or no observations, preserve the error and verify permissions and VM-agent connectivity before making a recovery claim.

Check the full sequence with `node ../verify-recovery.mjs captures/baseline.json captures/incident.json captures/follow-up.json`. The verifier requires matching endpoints and client networks, ordered capture timestamps, and verified private reads from both networks before and after the DNS incident. Its elapsed time is the interval between the incident and follow-up observations.

## Teardown

Keep a redacted copy of the reports. Run `terraform destroy` from the same workspace and review the planned deletions. Confirm the lab resource group, disks, IPs, endpoint, storage account, and DNS zone are gone. If Terraform was interrupted, check the Azure resource group directly and remove any leftover lab resources after verifying their names. [Azure Cost Management budgets](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/tutorial-acm-create-budgets)
