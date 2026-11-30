# 0006. One NAT gateway in the demo environment

**Status:** Accepted

## Context

Nodes live in private subnets and reach the internet (image pulls, AWS APIs) through a NAT gateway. A NAT gateway lives in one availability zone and has an hourly charge plus a per-GB processing charge.

## Decision

The demo uses one NAT gateway (`single_nat_gateway = true`). The network module supports one per AZ with a single variable.

## Trade-off

If the NAT's AZ fails, nodes in the other AZ lose outbound internet: running pods keep serving, but new image pulls and calls to AWS APIs from that AZ fail until the AZ recovers. For a demo that is acceptable; for production, set `single_nat_gateway = false` and pay for one per AZ. VPC endpoints (ECR, STS, Secrets Manager, S3) would cut both NAT traffic cost and this dependency, and are the next step if traffic grows.
