terraform {
  required_version = ">= 1.6.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
  }
}

provider "azurerm" {
  features {}
  subscription_id = var.subscription_id
}

variable "subscription_id" {
  description = "Azure subscription ID for the isolated lab."
  type        = string
}

variable "region" {
  description = "Approved Azure region with sufficient quota."
  type        = string
  default     = "eastus"
}

variable "storage_name" {
  description = "Globally unique lowercase Azure Storage name, 3 to 24 letters and numbers."
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9]{3,24}$", var.storage_name))
    error_message = "Choose a valid lowercase Storage Account name."
  }
}

variable "resource_group_name" {
  description = "Name for a new resource group used only by this lab."
  type        = string
  default     = "rg-private-endpoint-replay"
}

variable "ssh_public_key" {
  description = "OpenSSH-format public key. The lab denies all inbound VM traffic and uses Azure Run Command."
  type        = string
}

variable "peer_zone_link_enabled" {
  description = "Healthy by default. Set false in this isolated lab to reproduce the missing virtual network link."
  type        = bool
  default     = true
}

variable "vm_size" {
  description = "Small Linux VM type available in your subscription and region."
  type        = string
  default     = "Standard_B1s"
}

locals {
  clients = {
    primary = { cidr = "10.10.0.0/16", subnet = "10.10.1.0/24" }
    peered  = { cidr = "10.20.0.0/16", subnet = "10.20.1.0/24" }
  }

  link_networks = var.peer_zone_link_enabled ? toset(["primary", "peered"]) : toset(["primary"])
}

resource "azurerm_resource_group" "lab" {
  name     = var.resource_group_name
  location = var.region
  tags     = { purpose = "short-lived-resilience-replay-lab" }
}

resource "azurerm_virtual_network" "client" {
  for_each            = local.clients
  name                = "replay-${each.key}"
  location            = azurerm_resource_group.lab.location
  resource_group_name = azurerm_resource_group.lab.name
  address_space       = [each.value.cidr]
}

resource "azurerm_subnet" "client" {
  for_each             = local.clients
  name                 = "clients"
  resource_group_name  = azurerm_resource_group.lab.name
  virtual_network_name = azurerm_virtual_network.client[each.key].name
  address_prefixes     = [each.value.subnet]
}

resource "azurerm_subnet" "endpoint" {
  name                              = "private-endpoint"
  resource_group_name               = azurerm_resource_group.lab.name
  virtual_network_name              = azurerm_virtual_network.client["primary"].name
  address_prefixes                  = ["10.10.2.0/24"]
  private_endpoint_network_policies = "Disabled"
}

resource "azurerm_virtual_network_peering" "link" {
  for_each                     = local.clients
  name                         = "replay-${each.key}-outgoing"
  resource_group_name          = azurerm_resource_group.lab.name
  virtual_network_name         = azurerm_virtual_network.client[each.key].name
  remote_virtual_network_id    = azurerm_virtual_network.client[each.key == "primary" ? "peered" : "primary"].id
  allow_virtual_network_access = true
}

resource "azurerm_network_security_group" "client" {
  name                = "replay-client-nsg"
  location            = azurerm_resource_group.lab.location
  resource_group_name = azurerm_resource_group.lab.name

  security_rule {
    name                       = "deny-inbound"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Deny"
    protocol                   = "*"
    source_port_range          = "*"
    destination_port_range     = "*"
    source_address_prefix      = "*"
    destination_address_prefix = "*"
  }
}

resource "azurerm_network_interface_security_group_association" "client" {
  for_each                  = local.clients
  network_interface_id      = azurerm_network_interface.client[each.key].id
  network_security_group_id = azurerm_network_security_group.client.id
}

resource "azurerm_public_ip" "egress" {
  for_each            = local.clients
  name                = "replay-${each.key}-egress"
  location            = azurerm_resource_group.lab.location
  resource_group_name = azurerm_resource_group.lab.name
  allocation_method   = "Static"
  sku                 = "Standard"
}

resource "azurerm_network_interface" "client" {
  for_each            = local.clients
  name                = "replay-${each.key}-nic"
  location            = azurerm_resource_group.lab.location
  resource_group_name = azurerm_resource_group.lab.name

  ip_configuration {
    name                          = "internal"
    subnet_id                     = azurerm_subnet.client[each.key].id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = azurerm_public_ip.egress[each.key].id
  }
}

resource "azurerm_linux_virtual_machine" "client" {
  for_each                        = local.clients
  name                            = "replay-${each.key}"
  resource_group_name             = azurerm_resource_group.lab.name
  location                        = azurerm_resource_group.lab.location
  size                            = var.vm_size
  admin_username                  = "replay"
  disable_password_authentication = true
  network_interface_ids           = [azurerm_network_interface.client[each.key].id]
  depends_on                      = [azurerm_network_interface_security_group_association.client]

  admin_ssh_key {
    username   = "replay"
    public_key = var.ssh_public_key
  }

  identity {
    type = "SystemAssigned"
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
    disk_size_gb         = 32
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }
}

resource "azurerm_storage_account" "lab" {
  name                            = var.storage_name
  resource_group_name             = azurerm_resource_group.lab.name
  location                        = azurerm_resource_group.lab.location
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  public_network_access_enabled   = false
  shared_access_key_enabled       = false
  allow_nested_items_to_be_public = false
}

resource "azurerm_role_assignment" "blob" {
  for_each             = local.clients
  scope                = azurerm_storage_account.lab.id
  role_definition_name = each.key == "primary" ? "Storage Blob Data Contributor" : "Storage Blob Data Reader"
  principal_id         = azurerm_linux_virtual_machine.client[each.key].identity[0].principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_private_dns_zone" "blob" {
  name                = "privatelink.blob.core.windows.net"
  resource_group_name = azurerm_resource_group.lab.name
}

resource "azurerm_private_dns_zone_virtual_network_link" "blob" {
  for_each              = local.link_networks
  name                  = "replay-${each.key}-link"
  resource_group_name   = azurerm_resource_group.lab.name
  private_dns_zone_name = azurerm_private_dns_zone.blob.name
  virtual_network_id    = azurerm_virtual_network.client[each.key].id
  registration_enabled  = false
}

resource "azurerm_private_endpoint" "blob" {
  name                = "replay-blob"
  resource_group_name = azurerm_resource_group.lab.name
  location            = azurerm_resource_group.lab.location
  subnet_id           = azurerm_subnet.endpoint.id

  private_service_connection {
    name                           = "replay-blob-connection"
    private_connection_resource_id = azurerm_storage_account.lab.id
    subresource_names              = ["blob"]
    is_manual_connection           = false
  }

  private_dns_zone_group {
    name                 = "blob"
    private_dns_zone_ids = [azurerm_private_dns_zone.blob.id]
  }
}

output "resource_group" {
  value = azurerm_resource_group.lab.name
}

output "storage_hostname" {
  value = "${azurerm_storage_account.lab.name}.blob.core.windows.net"
}

output "endpoint_name" {
  value = azurerm_private_endpoint.blob.name
}

output "private_ip" {
  value = azurerm_private_endpoint.blob.private_service_connection[0].private_ip_address
}

output "client_vm_names" {
  value = { for name, vm in azurerm_linux_virtual_machine.client : name => vm.name }
}
