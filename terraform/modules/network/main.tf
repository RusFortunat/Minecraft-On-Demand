# Public-only network: the EC2 instance gets a public IP so players can reach
# it directly, and it pulls images / calls AWS APIs through the internet
# gateway. No NAT gateway, which keeps the idle cost at zero. One subnet is
# enough: the instance has to be in the world volume's availability zone.

resource "aws_vpc" "main" {
  cidr_block = var.vpc_cidr

  tags = {
    Name = var.project_name
  }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id

  tags = {
    Name = var.project_name
  }
}

resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  availability_zone       = var.availability_zone
  cidr_block              = cidrsubnet(var.vpc_cidr, 8, 0)
  map_public_ip_on_launch = true

  tags = {
    Name = "${var.project_name}-public"
  }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = {
    Name = "${var.project_name}-public"
  }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# --- Server -----------------------------------------------------------------
# For the EC2 instance. The backup instance has its own (backup module). The task uses host networking, so it shares this group.
# Only the game port is open inbound (no SSH).
resource "aws_security_group" "minecraft" {
  name        = "${var.project_name}-minecraft"
  description = "Minecraft server instance"
  vpc_id      = aws_vpc.main.id

  tags = {
    Name = "${var.project_name}-minecraft"
  }
}

resource "aws_vpc_security_group_ingress_rule" "minecraft" {
  security_group_id = aws_security_group.minecraft.id
  description       = "Minecraft Java Edition"
  ip_protocol       = "tcp"
  from_port         = 25565
  to_port           = 25565
  cidr_ipv4         = "0.0.0.0/0"
}

# Outbound is needed for image pulls, Mojang downloads and AWS API calls.
resource "aws_vpc_security_group_egress_rule" "all" {
  security_group_id = aws_security_group.minecraft.id
  description       = "All outbound"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}
