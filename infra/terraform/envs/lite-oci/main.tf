# Eye for i "lite" on Oracle Cloud Always Free: one Ampere A1 (Arm) VM running k3s.
# Everything on it is installed from Git by deploy/lite/bootstrap.sh.
# Stay inside the Always Free limits (docs/lite.md) and this costs nothing.

data "oci_identity_availability_domains" "ads" {
  compartment_id = var.tenancy_ocid
}

# Latest Canonical Ubuntu 24.04 for Arm that fits the A1 shape.
data "oci_core_images" "ubuntu" {
  compartment_id           = var.compartment_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = "VM.Standard.A1.Flex"
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

locals {
  name   = "lookout-lite"
  ad     = data.oci_identity_availability_domains.ads.availability_domains[var.availability_domain_index].name
  domain = var.domain # empty: bootstrap.sh uses <public-ip>.sslip.io
  tags   = { project = "lookout", environment = "lite", "managed-by" = "terraform" }
}

resource "oci_core_vcn" "this" {
  compartment_id = var.compartment_ocid
  display_name   = local.name
  cidr_blocks    = ["10.60.0.0/16"]
  dns_label      = "lookout"
  freeform_tags  = local.tags
}

resource "oci_core_internet_gateway" "this" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.this.id
  display_name   = local.name
  freeform_tags  = local.tags
}

resource "oci_core_route_table" "public" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.this.id
  display_name   = "${local.name}-public"
  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.this.id
  }
  freeform_tags = local.tags
}

resource "oci_core_security_list" "this" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.this.id
  display_name   = local.name

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
  }

  # The public website: Eye for i and Grafana through Traefik, plus Let's Encrypt's HTTP check.
  dynamic "ingress_security_rules" {
    for_each = [80, 443]
    content {
      source   = "0.0.0.0/0"
      protocol = "6"
      tcp_options {
        min = ingress_security_rules.value
        max = ingress_security_rules.value
      }
    }
  }

  # SSH and the Kubernetes API: your addresses only.
  dynamic "ingress_security_rules" {
    for_each = { for pair in setproduct(var.admin_cidrs, [22, 6443]) : "${pair[0]}-${pair[1]}" => pair }
    content {
      source   = ingress_security_rules.value[0]
      protocol = "6"
      tcp_options {
        min = ingress_security_rules.value[1]
        max = ingress_security_rules.value[1]
      }
    }
  }

  # Path MTU discovery
  ingress_security_rules {
    source   = "0.0.0.0/0"
    protocol = "1"
    icmp_options {
      type = 3
      code = 4
    }
  }

  freeform_tags = local.tags
}

resource "oci_core_subnet" "public" {
  compartment_id    = var.compartment_ocid
  vcn_id            = oci_core_vcn.this.id
  display_name      = "${local.name}-public"
  cidr_block        = "10.60.1.0/24"
  dns_label         = "public"
  route_table_id    = oci_core_route_table.public.id
  security_list_ids = [oci_core_security_list.this.id]
  freeform_tags     = local.tags
}

resource "oci_core_instance" "this" {
  compartment_id      = var.compartment_ocid
  availability_domain = local.ad
  display_name        = local.name
  shape               = "VM.Standard.A1.Flex"

  # Encrypt traffic between the VM and its boot volume.
  launch_options {
    is_pv_encryption_in_transit_enabled = true
  }

  # Always Free allowance for Arm: see docs/lite.md for the current limit.
  shape_config {
    ocpus         = var.ocpus
    memory_in_gbs = var.memory_gb
  }

  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu.images[0].id
    boot_volume_size_in_gbs = 50
  }

  create_vnic_details {
    subnet_id        = oci_core_subnet.public.id
    assign_public_ip = true
    hostname_label   = "lookout"
  }

  # Legacy instance metadata (IMDSv1) off.
  instance_options {
    are_legacy_imds_endpoints_disabled = true
  }

  metadata = {
    ssh_authorized_keys = var.ssh_public_key
    user_data = base64encode(templatefile("${path.module}/../../templates/lite-cloud-init.yaml.tftpl", {
      domain             = local.domain
      tls                = var.tls
      git_revision       = var.git_revision
      repo_url           = "https://github.com/${var.github_repository}.git"
      repo_path          = var.github_repository
      open_host_firewall = true
    }))
  }

  freeform_tags = local.tags

  lifecycle {
    # A newer Ubuntu image must not replace the running server.
    ignore_changes = [source_details[0].source_id, metadata["user_data"]]
  }
}
