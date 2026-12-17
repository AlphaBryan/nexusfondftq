#!/usr/bin/env python3
"""
Extract Azure DevOps work item data and format for investigation.
Usage: python3 extract_wi_data.py <work-item-url>
"""

import sys
import json
import re
from pathlib import Path

def parse_wi_url(url):
    """Extract org, project, and work item ID from Azure DevOps URL."""
    # Formats: 
    # https://dev.azure.com/org/project/_workitems/edit/123
    # https://org.visualstudio.com/project/_workitems/edit/123
    match = re.search(r'/(dev\.azure\.com/([^/]+)|([^.]+)\.visualstudio\.com)/([^/]+)/_workitems/edit/(\d+)', url)
    if not match:
        raise ValueError(f"Invalid work item URL: {url}")
    
    if match.group(2):  # dev.azure.com format
        org = match.group(2)
    else:  # visualstudio.com format
        org = match.group(3)
    
    project = match.group(4)
    wi_id = match.group(5)
    return org, project, wi_id

def format_investigation_context(title, description, state, url):
    """Create a structured context for investigation."""
    return {
        "workItemID": re.search(r'\d+', url).group(0) if url else "unknown",
        "title": title,
        "state": state,
        "description": description[:500] if description else "No description",
        "url": url,
        "ticketDate": "extraction-timestamp"
    }

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python3 extract_wi_data.py <work-item-url>")
        sys.exit(1)
    
    url = sys.argv[1]
    org, project, wi_id = parse_wi_url(url)
    
    print(json.dumps({
        "org": org,
        "project": project,
        "workItemID": wi_id,
        "url": url,
        "status": "To be populated via Azure CLI"
    }, indent=2))
