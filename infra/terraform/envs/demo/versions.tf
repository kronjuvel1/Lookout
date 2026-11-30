terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 6.0, < 7.0"
    }
  }

  # Partial configuration: the bucket comes from backend.hcl, so no account ID is
  # committed. S3-native locking (use_lockfile) needs no DynamoDB table.
  #   terraform init -backend-config=backend.hcl
  backend "s3" {
    key          = "lookout/demo/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = local.tags
  }
}
