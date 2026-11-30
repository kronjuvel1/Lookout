terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 6.0, < 7.0"
    }
  }
  # Local state by default (one owner, no secrets in state). To use the S3 bucket from
  # ../../bootstrap instead, add a backend "s3" block like envs/demo.
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = "lookout", environment = "lite", managed-by = "terraform" }
  }
}
